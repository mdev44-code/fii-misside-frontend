import {Component, computed, inject, OnInit, signal} from '@angular/core';
import {ApiService} from "../../../core/services/api.service";
import {Member, Family} from "../../../shared/models";
import {catchError, Observable, of} from "rxjs";
import {NavbarComponent} from "../../../shared/components/navbar/navbar.component";
import {BottomNavComponent} from "../../../shared/components/bottom-nav/bottom-nav.component";
import {AuthService} from "../../../core/auth/auth.service";
import {RouterLink} from "@angular/router";
import {ToastService} from "../../../core/services/toast.service";
import {PhonePipe} from "../../../shared/pipes/phone.pipe";

type Tab = 'members' | 'families';

@Component({
  selector: 'app-members',
  standalone: true,
  imports: [
    NavbarComponent,
    BottomNavComponent,
    RouterLink,
    PhonePipe,
  ],
  templateUrl: './member-list.component.html',
  styleUrl: './member-list.component.scss'
})
export class MemberListComponent implements OnInit {
  private api   = inject(ApiService);
  private toast = inject(ToastService);
  auth          = inject(AuthService);

  // ── Onglets ────────────────────────────────────────────────
  activeTab = signal<Tab>('members');

  setTab(tab: Tab) {
    this.activeTab.set(tab);
    this.closeFamilyForm();
    this.closeManageMembers();
  }

  // ── Membres (existant) ─────────────────────────────────────
  loading = signal(true);
  members = signal<Member[]>([]);
  search  = signal('');

  filtered = computed(() => {
    const q = this.search().toLowerCase().trim();
    if (!q) return this.members();
    return this.members().filter(m =>
      m.full_name.toLowerCase().includes(q) ||
      m.phone_number.includes(q) ||
      (m.email ?? '').toLowerCase().includes(q)
    );
  });

  counts = computed(() => {
    const all = this.members();
    return {
      total:     all.length,
      admin:     all.filter(m => m.role === 'admin').length,
      treasurer: all.filter(m => m.role === 'treasurer').length,
      manager:   all.filter(m => m.role === 'manager').length,
      member:    all.filter(m => m.role === 'member').length,
    };
  });

  ngOnInit() {
    this.api.get<Member[]>('/members')
      .pipe(catchError(() => of([] as Member[])))
      .subscribe(list => {
        this.members.set(list);
        this.loading.set(false);
      });
    this.loadFamilies();
  }

  // ── Familles ───────────────────────────────────────────────
  families        = signal<Family[]>([]);
  loadingFamilies = signal(false);

  // Formulaire création / édition
  showFamilyForm = signal(false);
  editingFamily  = signal<Family | null>(null);
  familyName     = signal('');
  savingFamily   = signal(false);

  // Gestion membres d'une famille
  managingFamily = signal<Family | null>(null);
  selectedIds    = signal<Set<string>>(new Set());

  // Suppression
  deletingId = signal<string | null>(null);

  loadFamilies() {
    this.loadingFamilies.set(true);
    this.api.get<Family[]>('/families')
      .pipe(catchError(() => of([] as Family[])))
      .subscribe(list => {
        this.families.set(list);
        this.loadingFamilies.set(false);
      });
  }

  openCreateFamily() {
    this.editingFamily.set(null);
    this.familyName.set('');
    this.showFamilyForm.set(true);
  }

  openEditFamily(family: Family) {
    this.editingFamily.set(family);
    this.familyName.set(family.name);
    this.showFamilyForm.set(true);
    this.managingFamily.set(null);
  }

  closeFamilyForm() {
    this.showFamilyForm.set(false);
    this.editingFamily.set(null);
    this.familyName.set('');
  }

  saveFamily() {
    const name = this.familyName().trim();
    if (!name) return;
    this.savingFamily.set(true);
    const editing = this.editingFamily();

    const req$ = editing
      ? this.api.patch<Family>(`/families/${editing.id}`, { name })
      : this.api.post<Family>('/families', { name });

    req$.subscribe({
      next: saved => {
        if (editing) {
          this.families.update(list => list.map(f => f.id === saved.id ? saved : f));
          this.toast.success(`Famille "${saved.name}" modifiée`);
        } else {
          this.families.update(list => [...list, saved]);
          this.toast.success(`Famille "${saved.name}" créée`);
        }
        this.savingFamily.set(false);
        this.closeFamilyForm();
      },
      error: err => {
        this.toast.error(err?.error?.message ?? 'Une erreur est survenue');
        this.savingFamily.set(false);
      },
    });
  }

  confirmDelete(id: string) { this.deletingId.set(id); }
  cancelDelete()             { this.deletingId.set(null); }

  deleteFamily(id: string) {
    this.api.deleteVoid(`/families/${id}`).subscribe({
      next: () => {
        this.families.update(list => list.filter(f => f.id !== id));
        this.deletingId.set(null);
        this.toast.success('Famille supprimée');
      },
      error: () => this.toast.error('Erreur lors de la suppression'),
    });
  }

  openManageMembers(family: Family) {
    this.managingFamily.set(family);
    this.selectedIds.set(new Set(family.members.map(m => m.member_id)));
    this.closeFamilyForm();
  }

  closeManageMembers() {
    this.managingFamily.set(null);
    this.selectedIds.set(new Set());
  }

  toggleMember(id: string) {
    this.selectedIds.update(set => {
      const next = new Set(set);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  saveMembers() {
    const family = this.managingFamily();
    if (!family) return;

    const currentIds = new Set(family.members.map(m => m.member_id));
    const selected   = this.selectedIds();
    const toAdd      = [...selected].filter(id => !currentIds.has(id));
    const toRemove   = [...currentIds].filter(id => !selected.has(id));

    if (toAdd.length === 0 && toRemove.length === 0) {
      this.closeManageMembers();
      return;
    }

    // Ajoute les nouveaux membres
    const add$: Observable<Family | null> = toAdd.length > 0
      ? this.api.post<Family>(`/families/${family.id}/members`, { member_ids: toAdd })
      : of(null);

    add$.subscribe({
      next: (updated: Family | null) => {
        if (updated) this.families.update(list => list.map(f => f.id === updated.id ? updated : f));

        // Retire les membres désélectionnés séquentiellement
        const removeNext = (ids: string[]) => {
          if (ids.length === 0) {
            this.toast.success('Membres mis à jour');
            this.loadFamilies();
            this.closeManageMembers();
            return;
          }
          const [first, ...rest] = ids;
          this.api.delete<Family>(`/families/${family.id}/members/${first}`)
            .pipe(catchError(() => of(null)))
            .subscribe(() => removeNext(rest));
        };
        removeNext(toRemove);
      },
      error: () => this.toast.error('Erreur lors de la mise à jour'),
    });
  }

  initials(name: string): string {
    return name.split(' ').slice(0, 2).map(n => n[0]?.toUpperCase() ?? '').join('');
  }

  roleLabel(role: string): string {
    const map: Record<string, string> = {
      admin: 'Administrateur', treasurer: 'Comptable',
      manager: 'Gestionnaire', member: 'Membre',
    };
    return map[role] ?? role;
  }

  roleColor(role: string): string {
    return role;
  }
}
