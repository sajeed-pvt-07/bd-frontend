import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDragPlaceholder, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ImageUploadComponent } from '../image-upload/image-upload.component';
import { emptyItem, ListField, ListItem, ListSchema, missingFields, serializeList, toggleOn } from '../../utils/config-lists';

interface ListRow {
  uid: number;
  item: ListItem;
}

/**
 * Edits a list config as items: add, edit, remove, and drag (or ↑/↓) to reorder.
 * Every change emits the config value in the format the site reads.
 */
@Component({
  selector: 'app-config-list-editor',
  standalone: true,
  imports: [FormsModule, CdkDropList, CdkDrag, CdkDragHandle, CdkDragPlaceholder, ImageUploadComponent],
  templateUrl: './config-list-editor.component.html',
  styleUrl: './config-list-editor.component.scss',
})
export class ConfigListEditorComponent implements OnChanges {
  @Input({ required: true }) schema!: ListSchema;
  @Input({ required: true }) items: ListItem[] = [];
  @Output() readonly valueChange = new EventEmitter<string>();
  /** Required fields left empty, as "Card 2: Title". */
  @Output() readonly missingChange = new EventEmitter<string[]>();

  /** Gives each row a stable identity for drag-and-drop and @for tracking. */
  rows: ListRow[] = [];
  private nextUid = 1;
  /** Photo lists can be shown as a grid of thumbnails (drag to reorder) or as the full list. */
  readonly view = signal<'grid' | 'list'>('list');
  private viewChosen = false;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['items']) {
      this.rows = this.items.map((item) => ({ uid: this.nextUid++, item: { ...item } }));
      if (!this.viewChosen) this.view.set(this.imageField ? 'grid' : 'list');
      this.emit();
    }
  }

  add(): void {
    this.rows.push({ uid: this.nextUid++, item: emptyItem(this.schema) });
    this.emit();
    // Focus the new item's first field once it's on screen.
    setTimeout(() => document.getElementById(`list-field-${this.rows.length - 1}-0`)?.focus());
  }

  /** Yes/no columns (e.g. "in the museum", "in the gift shop"). */
  get toggleFields(): ListField[] {
    return this.schema.fields.filter((field) => field.toggle);
  }

  isOn(field: ListField, item: ListItem): boolean {
    return toggleOn(field, item[field.key]);
  }

  onCount(field: ListField): number {
    return this.rows.filter((row) => toggleOn(field, row.item[field.key])).length;
  }

  /** A tick that can't be added because its max is reached. */
  isBlocked(field: ListField, item: ListItem): boolean {
    const max = field.toggle?.max;
    return max != null && !this.isOn(field, item) && this.onCount(field) >= max;
  }

  setToggle(field: ListField, item: ListItem, on: boolean): void {
    if (on && this.isBlocked(field, item)) return;
    item[field.key] = on ? 'yes' : 'no';
    this.emit();
  }

  setView(view: 'grid' | 'list'): void {
    this.viewChosen = true;
    this.view.set(view);
  }

  /** From the grid: show this item's details in the list. */
  openRow(row: ListRow): void {
    this.setView('list');
    setTimeout(() => document.getElementById(`list-row-${row.uid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** Moves a row to a typed position (1-based), for long lists where dragging is slow. */
  moveTo(index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const to = Math.max(1, Math.min(this.rows.length, Math.round(Number(input.value)) || index + 1)) - 1;
    input.value = String(to + 1);
    if (to === index) return;
    moveItemInArray(this.rows, index, to);
    this.emit();
  }

  /** The schema's image column, if it has one (for bulk upload: one new row per photo). */
  get imageField() {
    return this.schema.fields.find((field) => field.image) ?? null;
  }

  addWithImage(key: string, url: string): void {
    const item = emptyItem(this.schema);
    item[key] = url;
    this.rows.push({ uid: this.nextUid++, item });
    this.emit();
  }

  remove(index: number): void {
    const label = this.rowLabel(this.rows[index].item) || `this ${this.schema.itemName}`;
    if (!window.confirm(`Remove "${label}"?`)) return;
    this.rows.splice(index, 1);
    this.emit();
  }

  move(index: number, by: number): void {
    const to = index + by;
    if (to < 0 || to >= this.rows.length) return;
    moveItemInArray(this.rows, index, to);
    this.emit();
  }

  drop(event: CdkDragDrop<ListRow[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    moveItemInArray(this.rows, event.previousIndex, event.currentIndex);
    this.emit();
  }

  emit(): void {
    const items = this.rows.map((row) => row.item);
    this.valueChange.emit(serializeList(this.schema, items));
    this.missingChange.emit(missingFields(this.schema, items));
  }

  /** A short name for an item, for the remove prompt. */
  rowLabel(item: ListItem): string {
    const text = this.schema.fields.filter((field) => !field.image && !field.toggle).map((field) => item[field.key]).find((value) => value?.trim()) ?? '';
    return text.length > 40 ? text.slice(0, 40) + '…' : text;
  }
}
