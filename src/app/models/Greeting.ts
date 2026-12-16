export interface Greeting {
  id?: string;
  userId: string;
  message: string;
  title?: string;
  signature?: string;
  active?: boolean;
  /** Photos of a handwritten letter, in page order. Empty: the message is shown as a letter in handwriting. */
  letterImages?: string[];
}
