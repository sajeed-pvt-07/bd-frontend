import { Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home.component';
import { UserSelectionComponent } from './pages/user-selection/user-selection.component';
import { userSelectionGuardGuard } from './guards/user-selection-guard.guard';
import { GreetingComponent } from './pages/greeting/greeting.component';

/** The 3D cake (it brings the classic 2D page along, for browsers that can't do 3D). */
export const loadCakePage = () =>
  import('./pages/cake-celebration/cake-celebration.component').then((m) => m.CakeCelebrationComponent);

export const routes: Routes = [
  { path: 'home', component: HomeComponent },
  { path: 'birthday-celebration', loadComponent: loadCakePage },
  // The old preview links for the 3D cake.
  { path: 'cake', redirectTo: 'birthday-celebration' },
  { path: 'cake-night', redirectTo: 'birthday-celebration' },
  { path: 'user-selection', component: UserSelectionComponent },
  { path: 'greeting/:username', component: GreetingComponent, canActivate: [userSelectionGuardGuard] },
  {
    path: 'timeline/:username',
    loadComponent: () => import('./pages/timeline/timeline.component').then((m) => m.TimelineComponent),
    canActivate: [userSelectionGuardGuard],
  },
  {
    // Her dreams, as the trailer for the next season (after the last season, before thank-you).
    path: 'next-season',
    loadComponent: () => import('./pages/next-season/next-season.component').then((m) => m.NextSeasonComponent),
  },
  {
    // The DP Museum: entrance mosaic → 3D hall → snow-globe gift shop (skipped when there are no DPs).
    path: 'dp-eras',
    loadComponent: () => import('./pages/dp-eras/dp-eras.component').then((m) => m.DpErasComponent),
  },
  {
    path: 'thank-you',
    loadComponent: () => import('./pages/thank-you/thank-you.component').then((m) => m.ThankYouComponent),
  },
  { path: 'thank-you/:username', redirectTo: 'thank-you' },
  {
    path: 'write-back',
    loadComponent: () => import('./pages/write-back/write-back.component').then((m) => m.WriteBackComponent),
  },
  {
    // The surprise: a wheel of gifts, one saved spin.
    path: 'lucky-draw',
    loadComponent: () => import('./pages/lucky-draw/lucky-draw.component').then((m) => m.LuckyDrawComponent),
  },
  {
    // A spinning record and the party songs.
    path: 'party',
    loadComponent: () => import('./pages/party/party.component').then((m) => m.PartyComponent),
  },
  {
    // The end: the open-when notes (and the replay).
    path: 'open-when',
    loadComponent: () => import('./pages/open-when/open-when.component').then((m) => m.OpenWhenComponent),
  },
  {
    path: 'admin',
    loadComponent: () =>
      import('./pages/admin-workspace/admin-workspace.component').then(
        (module) => module.AdminWorkspaceComponent,
      ),
  },
  { path: '', redirectTo: 'home', pathMatch: 'full' },
  { path: '**', redirectTo: 'home' },
];
