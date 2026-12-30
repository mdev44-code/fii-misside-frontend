import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, of, map } from 'rxjs';

import { NavbarComponent } from '../../shared/components/navbar/navbar.component';
import { BottomNavComponent } from '../../shared/components/bottom-nav/bottom-nav.component';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { FcfaPipe } from '../../shared/pipes/fcfa.pipe';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import {
  ContributionCategory, ContributionMode, Member,
  UnclassifiedMember, UnclassifiedResponse,
} from '../../shared/models';

interface AssociationSettings {
  contribution_mode: ContributionMode;
  currency?: string;
  updated_at: string | null;
  updated_by_name: string | null;
}

type ModalKind =
  | null
  | { kind: 'switch-mode-confirm'; to: ContributionMode }
  | { kind: 'category-form'; mode: 'create' | 'edit'; category?: ContributionCategory }
  | { kind: 'category-delete-confirm'; category: ContributionCategory }
  | { kind: 'manage-members'; category: ContributionCategory }
  | { kind: 'assign-unclassified'; member: UnclassifiedMember };

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NavbarComponent, BottomNavComponent, FcfaPipe, PhonePipe],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit {
  private api   = inject(ApiService);
  private toast = inject(ToastService);
  auth          = inject(AuthService);

  loading  = signal(true);
  saving   = signal(false);

  settings      = signal<AssociationSettings | null>(null);
  categories    = signal<ContributionCategory[]>([]);
  unclassified  = signal<UnclassifiedMember[]>([]);
  members       = signal<Member[]>([]);

  loadingCategories   = signal(false);
  loadingUnclassified = signal(false);

  expanded = signal<string | null>(null);  // id de catégorie dépliée

  modal = signal<ModalKind>(null);

  // ── Formulaire "catégorie" (modale) ────────────────────────────────────────
  categoryFormName   = signal('');
  categoryFormAmount = signal<number | null>(null);
  categoryFormError  = signal<string | null>(null);

  // ── Membres sélectionnés dans "Gérer les membres" ──────────────────────────
  manageSelectedIds = signal<Set<string>>(new Set());

  // ── Catégorie choisie dans "Assigner" ──────────────────────────────────────
  assignCategoryId = signal<string | null>(null);

  mode = computed<ContributionMode>(() => this.settings()?.contribution_mode ?? 'free');

  hasCategories = computed(() => this.categories().length > 0);

  ngOnInit() {
    this.loadAll();
  }

  loadAll() {
    this.loading.set(true);
    forkJoin({
      settings:    this.api.get<AssociationSettings>('/contributions/settings').pipe(catchError(() => of(null))),
      categories:  this.api.get<ContributionCategory[]>('/contributions/categories').pipe(catchError(() => of([] as ContributionCategory[]))),
      unclassified: this.api.get<UnclassifiedResponse>('/contributions/unclassified').pipe(catchError(() => of<UnclassifiedResponse | null>(null))),
      members:     this.api.get<Member[]>('/members').pipe(catchError(() => of([] as Member[]))),
    }).subscribe(({ settings, categories, unclassified, members }) => {
      if (settings) this.settings.set(settings);
      this.categories.set(categories ?? []);
      this.unclassified.set(unclassified?.members ?? []);
      this.members.set(members ?? []);
      this.loading.set(false);
    });
  }

  reloadCategories() {
    this.loadingCategories.set(true);
    this.api.get<ContributionCategory[]>('/contributions/categories')
      .pipe(catchError(() => of([] as ContributionCategory[])))
      .subscribe(list => {
        this.categories.set(list ?? []);
        this.loadingCategories.set(false);
      });
  }

  reloadUnclassified() {
    this.loadingUnclassified.set(true);
    this.api.get<UnclassifiedResponse>('/contributions/unclassified')
      .pipe(catchError(() => of<UnclassifiedResponse | null>(null)))
      .subscribe(res => {
        this.unclassified.set(res?.members ?? []);
        this.loadingUnclassified.set(false);
      });
  }

  // ── Mode de cotisation ────────────────────────────────────────────────────
  requestModeChange(to: ContributionMode) {
    if (to === this.mode()) return;
    if (to === 'fixed') {
      this.modal.set({ kind: 'switch-mode-confirm', to });
    } else {
      this.commitModeChange(to);
    }
  }

  commitModeChange(to: ContributionMode) {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.patch<AssociationSettings>('/contributions/settings', { contribution_mode: to }).subscribe({
      next: (updated) => {
        this.settings.set(updated);
        this.saving.set(false);
        this.modal.set(null);
        this.toast.success(to === 'fixed' ? 'Mode fixe activé' : 'Mode libre activé');
      },
      error: (err) => {
        this.saving.set(false);
        const msg = this.pickError(err, 'Erreur lors de la sauvegarde');
        this.toast.error(msg);
      },
    });
  }

  // ── Expansion catégorie ───────────────────────────────────────────────────
  toggleExpand(id: string) {
    this.expanded.update(cur => cur === id ? null : id);
  }

  // ── Modale : créer / éditer ───────────────────────────────────────────────
  openCreateCategory() {
    this.categoryFormName.set('');
    this.categoryFormAmount.set(null);
    this.categoryFormError.set(null);
    this.modal.set({ kind: 'category-form', mode: 'create' });
  }

  openEditCategory(category: ContributionCategory) {
    this.categoryFormName.set(category.name);
    this.categoryFormAmount.set(category.amount);
    this.categoryFormError.set(null);
    this.modal.set({ kind: 'category-form', mode: 'edit', category });
  }

  onCategoryNameInput(e: Event) {
    this.categoryFormName.set((e.target as HTMLInputElement).value);
  }

  onCategoryAmountInput(e: Event) {
    const v = (e.target as HTMLInputElement).valueAsNumber;
    this.categoryFormAmount.set(Number.isFinite(v) ? v : null);
  }

  submitCategoryForm() {
    if (this.saving()) return;
    const m = this.modal();
    if (!m || m.kind !== 'category-form') return;

    const name = this.categoryFormName().trim();
    const amount = this.categoryFormAmount();

    if (!name) { this.categoryFormError.set('Le nom est requis.'); return; }
    if (amount === null || !Number.isFinite(amount) || amount <= 0) {
      this.categoryFormError.set('Le montant doit être supérieur à 0.');
      return;
    }

    this.saving.set(true);
    this.categoryFormError.set(null);
    const body = { name, amount };

    const req$ = m.mode === 'create'
      ? this.api.post<ContributionCategory>('/contributions/categories', body)
      : this.api.patch<ContributionCategory>(`/contributions/categories/${m.category!.id}`, body);

    req$.subscribe({
      next: () => {
        this.saving.set(false);
        this.modal.set(null);
        this.toast.success(m.mode === 'create' ? 'Catégorie créée' : 'Catégorie modifiée');
        this.reloadCategories();
      },
      error: (err) => {
        this.saving.set(false);
        this.categoryFormError.set(this.pickError(err, 'Impossible d\'enregistrer la catégorie.'));
      },
    });
  }

  // ── Modale : suppression ──────────────────────────────────────────────────
  openDeleteCategory(category: ContributionCategory) {
    this.modal.set({ kind: 'category-delete-confirm', category });
  }

  confirmDeleteCategory() {
    if (this.saving()) return;
    const m = this.modal();
    if (!m || m.kind !== 'category-delete-confirm') return;

    this.saving.set(true);
    this.api.deleteVoid(`/contributions/categories/${m.category.id}`).subscribe({
      next: () => {
        this.saving.set(false);
        this.modal.set(null);
        this.toast.success('Catégorie supprimée');
        this.reloadCategories();
        this.reloadUnclassified();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(this.pickError(err, 'Impossible de supprimer la catégorie.'));
      },
    });
  }

  // ── Modale : gérer les membres ────────────────────────────────────────────
  openManageMembers(category: ContributionCategory) {
    const initialIds = new Set(category.members.map(m => m.member_id));
    this.manageSelectedIds.set(initialIds);
    this.modal.set({ kind: 'manage-members', category });
  }

  isMemberSelected(id: string): boolean {
    return this.manageSelectedIds().has(id);
  }

  toggleMemberSelection(id: string) {
    this.manageSelectedIds.update(cur => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  saveManageMembers() {
    if (this.saving()) return;
    const m = this.modal();
    if (!m || m.kind !== 'manage-members') return;

    const targetCategoryId = m.category.id;
    const previousIds = new Set(m.category.members.map(mm => mm.member_id));
    const nextIds = new Set(this.manageSelectedIds());

    const toRemove = [...previousIds].filter(id => !nextIds.has(id));
    const toAdd = [...nextIds].filter(id => !previousIds.has(id));

    // Aucun changement : juste fermer la modale.
    if (toRemove.length === 0 && toAdd.length === 0) {
      this.modal.set(null);
      return;
    }

    // Snapshot utilisé pour calculer les déplacés (localisation avant PUT).
    const snapshot = this.categories();
    const moved = toAdd
      .map(id => {
        const prev = snapshot.find(c =>
          c.id !== targetCategoryId && c.members.some(mm => mm.member_id === id)
        );
        if (!prev) return null;
        const info = prev.members.find(mm => mm.member_id === id)!;
        return { full_name: info.full_name, from_category_name: prev.name };
      })
      .filter((x): x is { full_name: string; from_category_name: string } => x !== null);

    // Chaque DELETE retire un membre décoché.
    // Un seul PUT ajoute tous les nouveaux cochés (déplace ceux d'une autre
    // catégorie). PUT n'est jamais appelé avec une liste vide.
    type Op = { ok: true } | { ok: false; error: unknown; context: string };

    const removeOps = toRemove.map(id =>
      this.api.deleteVoid(`/contributions/categories/${targetCategoryId}/members/${id}`).pipe(
        map(() => ({ ok: true } as Op)),
        catchError(err => of({ ok: false, error: err, context: 'remove' } as Op)),
      )
    );

    const addOp = toAdd.length > 0
      ? this.api.put<ContributionCategory>(`/contributions/categories/${targetCategoryId}/members`, { member_ids: toAdd }).pipe(
          map(() => ({ ok: true } as Op)),
          catchError(err => of({ ok: false, error: err, context: 'add' } as Op)),
        )
      : null;

    this.saving.set(true);
    const ops$ = addOp ? [...removeOps, addOp] : removeOps;

    forkJoin(ops$).subscribe((results: Op[]) => {
      this.saving.set(false);
      this.modal.set(null);
      const errors = results.filter(r => !r.ok) as Extract<Op, { ok: false }>[];
      if (errors.length === 0) {
        if (moved.length > 0) {
          const names = moved.map(x => `${x.full_name} (${x.from_category_name})`).join(', ');
          this.toast.success(`Membres mis à jour · ${moved.length} déplacé(s) depuis une autre catégorie — ${names}`);
        } else {
          this.toast.success('Membres mis à jour');
        }
      } else {
        // Partie des opérations a échoué : on remonte le premier message serveur.
        this.toast.error(this.pickError(errors[0].error, 'Certaines modifications ont échoué.'));
      }
      // Rechargement systématique, même en erreur partielle.
      this.reloadCategories();
      this.reloadUnclassified();
    });
  }

  // ── Retirer un membre d'une catégorie (depuis la liste dépliée) ───────────
  removeMemberFromCategory(category: ContributionCategory, member: { member_id: string; full_name: string }) {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.deleteVoid(`/contributions/categories/${category.id}/members/${member.member_id}`).subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(`${member.full_name} retiré de la catégorie`);
        this.reloadCategories();
        this.reloadUnclassified();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(this.pickError(err, 'Impossible de retirer ce membre.'));
      },
    });
  }

  // ── Modale : assigner un non classé ───────────────────────────────────────
  openAssignUnclassified(member: UnclassifiedMember) {
    this.assignCategoryId.set(this.categories()[0]?.id ?? null);
    this.modal.set({ kind: 'assign-unclassified', member });
  }

  onAssignCategoryChange(e: Event) {
    this.assignCategoryId.set((e.target as HTMLSelectElement).value || null);
  }

  // Choix d'une catégorie dans la modale "Affecter" via une carte cliquable.
  selectAssignCategory(id: string) {
    this.assignCategoryId.set(id);
  }

  // Navigation clavier sur la liste radiogroup "Affecter".
  onAssignCategoryKey(e: KeyboardEvent, index: number) {
    const cats = this.categories();
    if (cats.length === 0) return;
    let targetIndex: number | null = null;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        targetIndex = (index + 1) % cats.length;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        targetIndex = (index - 1 + cats.length) % cats.length;
        break;
      case 'Home':
        targetIndex = 0;
        break;
      case 'End':
        targetIndex = cats.length - 1;
        break;
      case ' ':
      case 'Enter':
        this.selectAssignCategory(cats[index].id);
        e.preventDefault();
        return;
      default:
        return;
    }
    if (targetIndex === null) return;
    e.preventDefault();
    const next = cats[targetIndex];
    this.selectAssignCategory(next.id);
    const el = document.getElementById(`assign-cat-${next.id}`);
    el?.focus();
  }

  confirmAssignUnclassified() {
    if (this.saving()) return;
    const m = this.modal();
    const catId = this.assignCategoryId();
    if (!m || m.kind !== 'assign-unclassified' || !catId) return;

    const cat = this.categories().find(c => c.id === catId);
    if (!cat) return;

    // On envoie l'union (catégorie courante + ce membre) via PUT.
    const current = new Set(cat.members.map(x => x.member_id));
    current.add(m.member.member_id);
    const body = { member_ids: Array.from(current) };

    this.saving.set(true);
    this.api.put<ContributionCategory>(`/contributions/categories/${catId}/members`, body).subscribe({
      next: () => {
        this.saving.set(false);
        this.modal.set(null);
        this.toast.success(`${m.member.full_name} affecté à ${cat.name}`);
        this.reloadCategories();
        this.reloadUnclassified();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(this.pickError(err, 'Impossible d\'affecter ce membre.'));
      },
    });
  }

  // ── Utilitaires ───────────────────────────────────────────────────────────
  closeModal() { if (!this.saving()) this.modal.set(null); }

  modalKind(): string | null {
    const m = this.modal();
    return m ? m.kind : null;
  }

  pickError(err: unknown, fallback: string): string {
    const anyErr = err as { error?: { message?: string }; message?: string };
    return anyErr?.error?.message ?? anyErr?.message ?? fallback;
  }

  initials(name: string): string {
    return name.split(' ').slice(0, 2).map(n => n[0]?.toUpperCase() ?? '').join('');
  }

  formatDate(iso: string | null): string {
    if (!iso) return '—';
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  }

  // Accès typé aux variants de la modale depuis le template.
  get modalValue() { return this.modal(); }
}
