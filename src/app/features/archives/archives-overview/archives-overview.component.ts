import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { map } from 'rxjs/operators';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { AuthService } from '../../../core/auth/auth.service';
import { ApiService } from '../../../core/services/api.service';
import { ToastService } from '../../../core/services/toast.service';
import { NavbarComponent } from '../../../shared/components/navbar/navbar.component';
import { BottomNavComponent } from '../../../shared/components/bottom-nav/bottom-nav.component';
import { Archive, ArchiveFileType, UpdateArchiveRequest, ApiResponse } from '../../../shared/models';
import { environment } from '../../../../environments/environment';

type FilterType = 'all' | ArchiveFileType;

interface PendingFile {
  file: File;
  title: string;
  name: string;
}

@Component({
  selector: 'app-archives-overview',
  standalone: true,
  imports: [CommonModule, NavbarComponent, BottomNavComponent],
  templateUrl: './archives-overview.component.html',
  styleUrl: './archives-overview.component.scss',
})
export class ArchivesOverviewComponent implements OnInit {
  auth       = inject(AuthService);
  private api       = inject(ApiService);
  private http      = inject(HttpClient);
  private toast     = inject(ToastService);
  private sanitizer = inject(DomSanitizer);

  archives     = signal<Archive[]>([]);
  loading      = signal(false);
  activeFilter = signal<FilterType>('all');

  // Upload multi-fichiers
  uploading       = signal(false);
  showUploadForm  = signal(false);
  pendingFiles    = signal<PendingFile[]>([]);
  uploadFileError = signal('');
  uploadProgress  = signal(0);
  isDragging      = signal(false);

  // Rétrocompatibilité (utilisé dans submitUpload)
  uploadTitle = signal('');
  uploadFile  = signal<File | null>(null);

  // Lecteur inline
  activeMedia = signal<Archive | null>(null);

  // Edition titre
  editingId    = signal<string | null>(null);
  editingTitle = signal('');
  savingEdit   = signal(false);

  // Suppression
  deletingId = signal<string | null>(null);

  canManage = computed(() => this.auth.isAdmin() || this.auth.isManager());

  readonly filters: { key: FilterType; label: string }[] = [
    { key: 'all',      label: 'Tout'      },
    { key: 'image',    label: 'Images'    },
    { key: 'video',    label: 'Vidéos'    },
    { key: 'audio',    label: 'Audio'     },
    { key: 'document', label: 'Documents' },
  ];

  filteredArchives = computed(() => {
    const f = this.activeFilter();
    if (f === 'all') return this.archives();
    return this.archives().filter(a => a.file_type === f);
  });

  countByType(type: ArchiveFileType): number {
    return this.archives().filter(a => a.file_type === type).length;
  }

  ngOnInit(): void { this.loadArchives(); }

  loadArchives(): void {
    this.loading.set(true);
    this.api.get<Archive[]>('/archives').subscribe({
      next: data => { this.archives.set(data); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  // ── Upload multi-fichiers ──────────────────────────────────

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files) this.addFiles(Array.from(input.files));
    input.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    const files = event.dataTransfer?.files;
    if (files) this.addFiles(Array.from(files));
  }

  private static readonly MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;
  private static readonly MAX_FILE_SIZE_LABEL = '100 Mo';

  private addFiles(files: File[]): void {
    this.uploadFileError.set('');
    const valid: PendingFile[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      if (file.size > ArchivesOverviewComponent.MAX_FILE_SIZE_BYTES) {
        rejected.push(`"${file.name}" (${this.formatSize(file.size)})`);
        continue;
      }
      // Évite les doublons
      if (this.pendingFiles().some(p => p.name === file.name && p.file.size === file.size)) continue;
      valid.push({
        file,
        name: file.name,
        title: file.name.replace(/\.[^/.]+$/, ''),
      });
    }
    if (rejected.length) {
      this.uploadFileError.set(
        `Fichier${rejected.length > 1 ? 's' : ''} ignoré${rejected.length > 1 ? 's' : ''} car plus volumineux que ${ArchivesOverviewComponent.MAX_FILE_SIZE_LABEL} : ${rejected.join(', ')}.`
      );
    }
    this.pendingFiles.update(list => [...list, ...valid]);
  }

  updatePendingTitle(index: number, title: string): void {
    this.pendingFiles.update(list =>
      list.map((item, i) => i === index ? { ...item, title } : item)
    );
  }

  removePending(index: number): void {
    this.pendingFiles.update(list => list.filter((_, i) => i !== index));
  }

  submitUpload(): void {
    const files = this.pendingFiles();
    if (files.length === 0) return;
    this.uploading.set(true);
    this.uploadProgress.set(0);

    const uploadNext = (index: number) => {
      if (index >= files.length) {
        this.uploading.set(false);
        this.resetUploadForm();
        this.toast.success(
          files.length === 1
            ? `"${files[0].title}" archivé avec succès`
            : `${files.length} fichiers archivés avec succès`
        );
        return;
      }
      const item = files[index];
      const formData = new FormData();
      formData.append('file', item.file);
      const params = new HttpParams().set('title', item.title.trim() || item.name);

      this.http.post<ApiResponse<Archive>>(
        `${environment.apiUrl}/archives/upload`,
        formData,
        { params }
      ).pipe(map(r => r.data)).subscribe({
        next: archive => {
          this.archives.update(list => [archive, ...list]);
          this.uploadProgress.set(index + 1);
          uploadNext(index + 1);
        },
        error: err => {
          const serverMessage =
            (err?.error && typeof err.error === 'object' && typeof err.error.message === 'string' && err.error.message)
            || (typeof err?.error === 'string' && err.error)
            || null;
          let msg: string;
          if (err?.status === 429) {
            msg = serverMessage || 'Trop de requêtes — veuillez réessayer dans quelques instants.';
            this.toast.warning(msg);
          } else {
            msg = serverMessage || `Erreur sur "${item.title}"`;
            this.toast.error(msg);
          }
          uploadNext(index + 1); // continue les autres
        },
      });
    };

    uploadNext(0);
  }

  resetUploadForm(): void {
    this.showUploadForm.set(false);
    this.pendingFiles.set([]);
    this.uploadFileError.set('');
    this.uploadProgress.set(0);
  }

  // ── SafeUrl pour iframe PDF ────────────────────────────────

  safeUrl(url: string): SafeResourceUrl {
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }

  // ── Lecteur inline ─────────────────────────────────────────

  openMedia(archive: Archive): void {
    this.activeMedia.set(archive);
    document.body.style.overflow = 'hidden';
  }

  closeMedia(): void {
    this.activeMedia.set(null);
    document.body.style.overflow = '';
  }

  // ── Edition ────────────────────────────────────────────────

  startEdit(archive: Archive, event: Event): void {
    event.stopPropagation();
    this.editingId.set(archive.id);
    this.editingTitle.set(archive.title);
  }

  cancelEdit(): void { this.editingId.set(null); this.editingTitle.set(''); }

  saveEdit(archiveId: string): void {
    const title = this.editingTitle().trim();
    if (!title) return;
    this.savingEdit.set(true);
    this.api.patch<Archive>(`/archives/${archiveId}`, { title } as UpdateArchiveRequest).subscribe({
      next: updated => {
        this.archives.update(list => list.map(a => a.id === updated.id ? updated : a));
        this.toast.success('Archive renommée');
        this.cancelEdit();
        this.savingEdit.set(false);
      },
      error: () => { this.toast.error('Erreur'); this.savingEdit.set(false); },
    });
  }

  // ── Suppression ────────────────────────────────────────────

  confirmDelete(id: string, event: Event): void { event.stopPropagation(); this.deletingId.set(id); }
  cancelDelete(): void { this.deletingId.set(null); }

  deleteArchive(id: string): void {
    this.api.deleteVoid(`/archives/${id}`).subscribe({
      next: () => {
        this.archives.update(list => list.filter(a => a.id !== id));
        this.deletingId.set(null);
        this.toast.success('Archive supprimée');
      },
      error: () => this.toast.error('Erreur lors de la suppression'),
    });
  }

  // ── Download ───────────────────────────────────────────────

  downloadFile(archive: Archive, event: Event): void {
    event.stopPropagation();
    const link = document.createElement('a');
    link.href = archive.file_url;
    link.download = archive.original_filename;
    link.target = '_blank';
    link.click();
  }

  // ── Helpers ────────────────────────────────────────────────

  fileIcon(type: string): string {
    const icons: Record<string, string> = {
      image: '🖼️', video: '🎬', audio: '🎵', document: '📄',
    };
    return icons[type] ?? '📁';
  }

  fileTypeLabel(type: ArchiveFileType): string {
    const labels: Record<ArchiveFileType, string> = {
      image: 'Image', video: 'Vidéo', audio: 'Audio', document: 'Document',
    };
    return labels[type] ?? type;
  }

  formatSize(bytes: number | null): string {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} o`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  }

  formatDate(iso: string): string {
    const d = new Date(iso);
    const now = new Date();
    const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000);
    if (diffDays === 0) return "Aujourd'hui";
    if (diffDays === 1) return 'Hier';
    if (diffDays < 7) return `Il y a ${diffDays} jours`;
    return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  isImage(archive: Archive): boolean { return archive.file_type === 'image'; }
  isVideo(archive: Archive): boolean { return archive.file_type === 'video'; }
  isAudio(archive: Archive): boolean { return archive.file_type === 'audio'; }
}
