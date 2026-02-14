export type Session =
  | { kind: "anonymous" }
  | { kind: "admin" }
  | { kind: "friend"; userId: string; nickname: string };

export interface Post {
  id: string;
  locationName: string;
  lat: number;
  lng: number;
  text: string;
  images: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ManagedUser {
  id: string;
  nickname: string;
  infoMessage: string;
  approved: boolean;
  createdAt: string;
  approvedAt?: string;
}

export interface ManagedUsers {
  pending: ManagedUser[];
  approved: ManagedUser[];
}

export interface PostDraft {
  locationName: string;
  lat: string;
  lng: string;
  text: string;
  imageLinks: string;
  uploadedImages: string[];
}
