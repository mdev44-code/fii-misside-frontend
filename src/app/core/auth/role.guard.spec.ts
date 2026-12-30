import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  Route,
  Router,
  Routes,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';

import { roleGuard } from './role.guard';
import { AuthService } from './auth.service';
import { Role } from '../../shared/models';
import { routes } from '../../app.routes';

type MaybeRole = Role | null;

const ALL_ROLES: Role[] = ['admin', 'treasurer', 'manager', 'member'];

interface RouteCase {
  path: string;
  allowed: Role[];
}

const ROUTE_CASES: RouteCase[] = [
  { path: 'members/invite',                    allowed: ['admin'] },
  { path: 'members/group-invite',              allowed: ['admin'] },
  { path: 'treasury/actions',                  allowed: ['treasurer', 'admin'] },
  { path: 'contributions/status',              allowed: ['treasurer', 'admin'] },
  { path: 'contributions/status/:year/:month', allowed: ['treasurer', 'admin'] },
  { path: 'settings',                          allowed: ['treasurer', 'admin'] },
  { path: 'projects/new',                      allowed: ['manager', 'admin'] },
  { path: 'projects/:id/edit',                 allowed: ['manager', 'admin'] },
];

function findRoute(tree: Routes, path: string): Route | undefined {
  for (const r of tree) {
    if (r.path === path) {
      return r;
    }
    if (r.children) {
      const found = findRoute(r.children, path);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

function configureFor(role: MaybeRole): { createUrlTreeSpy: jasmine.Spy; urlTree: UrlTree } {
  const urlTree = {} as UrlTree;
  const createUrlTreeSpy = jasmine.createSpy('createUrlTree').and.returnValue(urlTree);
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { userRole: () => role } },
      { provide: Router, useValue: { createUrlTree: createUrlTreeSpy } },
    ],
  });
  return { createUrlTreeSpy, urlTree };
}

function runGuard(guard: CanActivateFn): boolean | UrlTree {
  const snapshot = {} as ActivatedRouteSnapshot;
  const state = {} as RouterStateSnapshot;
  return TestBed.runInInjectionContext(
    () => guard(snapshot, state),
  ) as boolean | UrlTree;
}

describe('roleGuard (unit)', () => {
  it('autorise un rôle inclus dans allowedRoles', () => {
    configureFor('admin');
    const result = runGuard(roleGuard(['admin']));
    expect(result).toBe(true);
  });

  it('autorise admin quand admin figure parmi plusieurs rôles autorisés', () => {
    configureFor('admin');
    const result = runGuard(roleGuard(['treasurer', 'admin']));
    expect(result).toBe(true);
  });

  it('redirige un rôle non autorisé vers "/"', () => {
    const { createUrlTreeSpy, urlTree } = configureFor('member');
    const result = runGuard(roleGuard(['admin']));
    expect(createUrlTreeSpy).toHaveBeenCalledWith(['/']);
    expect(result).toBe(urlTree);
  });

  it('redirige un utilisateur sans rôle (null) vers "/"', () => {
    const { createUrlTreeSpy, urlTree } = configureFor(null);
    const result = runGuard(roleGuard(['admin']));
    expect(createUrlTreeSpy).toHaveBeenCalledWith(['/']);
    expect(result).toBe(urlTree);
  });

  it('redirige un rôle hors liste (manager face à treasurer/admin) vers "/"', () => {
    const { createUrlTreeSpy, urlTree } = configureFor('manager');
    const result = runGuard(roleGuard(['treasurer', 'admin']));
    expect(createUrlTreeSpy).toHaveBeenCalledWith(['/']);
    expect(result).toBe(urlTree);
  });
});

describe('roleGuard (routes de app.routes.ts)', () => {
  for (const c of ROUTE_CASES) {
    describe(`route "${c.path}"`, () => {
      it('est déclarée dans routes et possède un canActivate non vide', () => {
        const route = findRoute(routes, c.path);
        expect(route)
          .withContext(`route introuvable: ${c.path}`)
          .toBeDefined();
        expect(route!.canActivate)
          .withContext(`canActivate manquant sur ${c.path}`)
          .toBeDefined();
        expect(route!.canActivate!.length)
          .withContext(`canActivate vide sur ${c.path}`)
          .toBeGreaterThan(0);
      });

      for (const role of ALL_ROLES) {
        const shouldAllow = c.allowed.includes(role);

        it(`rôle "${role}" → ${shouldAllow ? 'true' : 'redirection "/"'}`, () => {
          const route = findRoute(routes, c.path);
          if (!route || !route.canActivate || route.canActivate.length === 0) {
            fail(`canActivate introuvable pour ${c.path}`);
            return;
          }
          const guard = route.canActivate[0] as CanActivateFn;

          const { createUrlTreeSpy, urlTree } = configureFor(role);
          const result = runGuard(guard);

          if (shouldAllow) {
            expect(result).toBe(true);
            expect(createUrlTreeSpy).not.toHaveBeenCalled();
          } else {
            expect(createUrlTreeSpy).toHaveBeenCalledWith(['/']);
            expect(result).toBe(urlTree);
          }
        });
      }

      it('sans rôle (null) → redirection "/"', () => {
        const route = findRoute(routes, c.path);
        if (!route || !route.canActivate || route.canActivate.length === 0) {
          fail(`canActivate introuvable pour ${c.path}`);
          return;
        }
        const guard = route.canActivate[0] as CanActivateFn;

        const { createUrlTreeSpy, urlTree } = configureFor(null);
        const result = runGuard(guard);

        expect(createUrlTreeSpy).toHaveBeenCalledWith(['/']);
        expect(result).toBe(urlTree);
      });
    });
  }
});
