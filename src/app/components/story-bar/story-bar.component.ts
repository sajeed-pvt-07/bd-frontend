import { Component, Input } from '@angular/core';

/**
 * One quiet line above the profile cards, e.g. "3 seasons · 4 years · 48 memories".
 * The sentence comes from the profiles-stats-text config; nothing renders when it's blank,
 * so numbers never show up without their words.
 */
@Component({
  standalone: true,
  selector: 'app-story-bar',
  templateUrl: './story-bar.component.html',
  styleUrl: './story-bar.component.scss',
})
export class StoryBarComponent {
  @Input() text = '';
}
