export interface User {
    id?: string;
    name: string;
    dp: string;
    background: string;
    precedence?: number;
    subtitle?: string;
    active?: boolean;
    // Computed by the backend from the profile's timeline; read-only.
    firstDate?: string | null;
    lastDate?: string | null;
    memoryCount?: number;
    memoryDates?: string[];
}
