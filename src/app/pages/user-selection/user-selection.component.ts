import { Observable } from 'rxjs';
import { UserService } from './../../services/user.service';
import { Component, inject } from '@angular/core';
import { UserProfileComponent } from '../../components/user-profile/user-profile.component';
import { AsyncPipe, NgIf } from '@angular/common';
import { User } from '../../models/User';
import { Router } from '@angular/router';
import { LoadingIndicatorComponent } from '../../components/loading-indicator/loading-indicator.component';
import { AnalyticsService } from '../../services/analytics.service';
import { ConfigService } from '../../services/config.service';
import { SeasonService, StoryStats } from '../../services/season.service';
import { StoryBarComponent } from '../../components/story-bar/story-bar.component';
import { displayName, fillTemplate } from '../../utils/fill-template';

@Component({
  standalone: true,
  selector: 'app-user-selection',
  imports: [UserProfileComponent, AsyncPipe, NgIf, LoadingIndicatorComponent, StoryBarComponent],
  templateUrl: './user-selection.component.html',
  styleUrl: './user-selection.component.scss'
})
export class UserSelectionComponent {

  private readonly seasonService = inject(SeasonService);
  readonly configs$ = inject(ConfigService).getConfigs();
  readonly seasons$ = this.seasonService.seasons$;
  readonly stats$ = this.seasonService.stats$;

  loading$: Observable<boolean> = new Observable();
  selectedUser?: User;

  constructor(
    private UserService: UserService,
    private router: Router,
    private analyticsService: AnalyticsService,
  ) { }

  ngOnInit() {
    this.loading$ = this.UserService.getLoading();
  } 

  onUserSelected(user: User) {
    this.selectedUser = user;
    this.UserService.setSelectedUser(user);
    this.analyticsService.track('PROFILE_SELECT', { profileName: user.name });

    if (window.matchMedia('(max-width: 900px)').matches) {
      this.goToGreeting(user);
    }
  }

  statsText(template: string | undefined, stats: StoryStats | null): string {
    if (!template || !stats || stats.memories === 0) return '';
    return fillTemplate(template, { seasons: stats.seasons, years: stats.years, memories: stats.memories });
  }

  continueText(template: string | undefined): string {
    return fillTemplate(template, { name: displayName(this.selectedUser?.name) });
  }

  goToGreeting(user = this.selectedUser): void {
    if (!user) {
      return;
    }

    this.router.navigate(['/greeting', user.name], {
      state: { userId: user.id }
    });
  }

}
