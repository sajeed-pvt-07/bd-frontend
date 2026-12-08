import { Component } from '@angular/core';
import { ConfigService } from '../../services/config.service';
import { Observable } from 'rxjs';
import { AsyncPipe } from '@angular/common';
import confetti from "canvas-confetti";
import { Router } from '@angular/router';
import { LoadingIndicatorComponent } from '../loading-indicator/loading-indicator.component';
import { JourneyProgressService } from '../../services/journey-progress.service';


@Component({
  selector: 'app-welcome',
  imports: [AsyncPipe, LoadingIndicatorComponent],
  templateUrl: './welcome.component.html',
  styleUrl: './welcome.component.scss'
})
export class WelcomeComponent {

  config$:Observable<Map<string,string>>=new Observable();
  loading$: Observable<boolean> = new Observable();
  /** Where she stopped last time (from the seasons on), or null: shows "continue" next to start. */
  readonly resumeUrl: string | null;

  public constructor(private configService:ConfigService, private router:Router, journeyProgress: JourneyProgressService){
    this.resumeUrl = journeyProgress.resumeUrl();
  }

  resume() {
    if (this.resumeUrl) this.router.navigateByUrl(this.resumeUrl);
  }

  ngOnInit() {
    this.config$ = this.configService.getConfigs();
    this.loading$ = this.configService.getLoading();
    // The 3D cake comes next and is a big download: fetch it quietly now, so it opens straight away.
    window.setTimeout(() => void import('../../pages/cake-celebration/cake-celebration.component').catch(() => undefined), 1500);
  }

  celebrate() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.router.navigate(['/birthday-celebration']);
      return;
    }

    confetti({
      particleCount: 150,
      spread: 70,
      origin: { y: 0.6 }
    });


    setTimeout(() => {
      this.router.navigate(['/birthday-celebration']);
    }, 1500);
  }



}
