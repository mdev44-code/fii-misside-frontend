import { Component, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import { AuthService } from '../../../core/auth/auth.service';
import { Router, RouterLink } from '@angular/router';
import { ToastService } from '../../../core/services/toast.service';
import { toCanonicalPhone } from '../../../shared/utils/phone.util';

// ── Validateur combiné téléphone OU email ─────────────────────
// Email : regex locale. Téléphone : passe par libphonenumber-js (défaut SN),
// un numéro sans « + » n'est accepté que pour le pays par défaut.
function identifierValidator(control: AbstractControl): ValidationErrors | null {
  const raw = (control.value ?? '').trim();
  if (!raw) return null; // laissé à `required`
  if (raw.includes('@')) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? null : { invalidIdentifier: true };
  }
  return toCanonicalPhone(raw) ? null : { invalidIdentifier: true };
}

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent implements OnInit {
  private fb    = inject(FormBuilder);
  private auth  = inject(AuthService);
  private router = inject(Router);
  private toast  = inject(ToastService);

  mounted      = signal(false);
  loading      = signal(false);
  showPassword = signal(false);
  errorMessage = signal('');
  errorTone    = signal<'red' | 'amber'>('red');

  form = this.fb.nonNullable.group({
    identifier: ['', [Validators.required, identifierValidator]],
    password:   ['', [Validators.required]],
  });

  ngOnInit() {
    setTimeout(() => this.mounted.set(true), 60);
  }

  get isEmailInput(): boolean {
    return (this.form.get('identifier')?.value ?? '').trim().includes('@');
  }

  isInvalid(field: 'identifier' | 'password'): boolean {
    const ctrl = this.form.get(field);
    return !!(ctrl?.invalid && ctrl?.touched);
  }

  identifierError(): string {
    const ctrl = this.form.get('identifier');
    if (!ctrl?.touched || !ctrl?.invalid) return '';
    if (ctrl.hasError('required'))           return 'Ce champ est obligatoire';
    if (ctrl.hasError('invalidIdentifier'))  return 'Entrez un numéro (ex. 77 123 45 67, ou +224… pour la Guinée) ou une adresse email valide';
    return 'Valeur incorrecte';
  }

  onSubmit() {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.loading.set(true);
    this.errorMessage.set('');
    const { identifier, password } = this.form.getRawValue();

    const normalizedIdentifier = identifier.includes('@')
      ? identifier.trim()
      : (toCanonicalPhone(identifier) ?? identifier.trim());

    this.auth.login({ identifier: normalizedIdentifier, password }).subscribe({
      next: () => {
        this.toast.success('Connexion réussie. Bienvenue !');
        this.router.navigate(['/']);
      },
      error: (err) => {
        const status = err?.status ?? 0;
        if (status === 0) {
          this.errorTone.set('amber');
          this.errorMessage.set('Serveur injoignable. Vérifiez votre connexion internet et réessayez.');
        } else if (status >= 500) {
          this.errorTone.set('amber');
          this.errorMessage.set('Le serveur rencontre un problème. Réessayez dans un instant.');
        } else {
          this.errorTone.set('red');
          this.errorMessage.set(
            err?.error?.message ?? err?.error?.detail ?? 'Identifiant ou mot de passe incorrect.'
          );
        }
        this.loading.set(false);
      },
    });
  }
}
