import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { emptyItem, ListItem, ListSchema, missingFields, serializeList } from '../../utils/config-lists';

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
  imports: [FormsModule, CdkDropList, CdkDrag, CdkDragHandle],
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

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['items']) {
      this.rows = this.items.map((item) => ({ uid: this.nextUid++, item: { ...item } }));
      this.emit();
    }
  }

  add(): void {
    this.rows.push({ uid: this.nextUid++, item: emptyItem(this.schema) });
    this.emit();
    // Focus the new item's first field once it's on screen.
    setTimeout(() => document.getElementById(`list-field-${this.rows.length - 1}-0`)?.focus());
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
    const text = this.schema.fields.map((field) => item[field.key]).find((value) => value?.trim()) ?? '';
    return text.length > 40 ? text.slice(0, 40) + '…' : text;
  }
}
