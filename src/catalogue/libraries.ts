/** The libraries people can choose from: the only addresses a card number and PIN are ever sent to. */
import list from "./libraries.json" with { type: "json" };

export type Language = "fi" | "sv" | "en";

export interface Library {
  /** The first part of its address: "helmet" for helmet.finna.fi */
  id: string;
  /** Its code in the catalogue, such as "0/Helmet/" */
  building: string;
  name: Record<Language, string>;
}

export const LIBRARIES: readonly Library[] = list;

export function libraryById(id: string): Library | undefined {
  return LIBRARIES.find((l) => l.id === id);
}

export const hostOf = (library: Library): string => `${library.id}.finna.fi`;

/** A title's public page, for the person to open in their own browser */
export const titleAddress = (library: Library, record: string): string => `https://${hostOf(library)}/Record/${encodeURIComponent(record)}`;
