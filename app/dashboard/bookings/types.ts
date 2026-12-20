export interface Property {
  id: string;
  name: string;
}

export interface Receiver {
  id: string;
  name: string;
}

export interface Payment {
  id: string;
  type: string;
  amount: number;
  status: string;
  paidAt: string | null;
  method: string | null;
  receivedBy: string | null;
}

export interface Booking {
  id: string;
  propertyId: string;
  guestName: string;
  guestEmail: string | null;
  guestCount: number;
  contactNo: string | null;
  bookedBy: string | null;
  platform: string | null;
  stayType: string | null;
  checkIn: string;
  checkOut: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  hoursStayed: number | null;
  totalFee: number | null;
  status: string;
  source: string;
  notes: string | null;
  Property?: { name: string };
  Payment?: Payment[];
}

export type PayState = "UNPAID" | "PARTIAL" | "FULLY_PAID";

export function paidTotal(b: Booking) {
  return (b.Payment ?? []).filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
}

export function paymentState(b: Booking): PayState {
  const paid = paidTotal(b);
  const total = Number(b.totalFee ?? 0);
  if (paid <= 0) return "UNPAID";
  if (paid >= total && total > 0) return "FULLY_PAID";
  return "PARTIAL";
}

export const STATUS_TONE = {
  PENDING: "amber",
  CONFIRMED: "blue",
  CHECKED_IN: "green",
  CHECKED_OUT: "gray",
  CANCELLED: "danger",
} as const;

export const statusLabel = (s: string) =>
  s.charAt(0) + s.slice(1).toLowerCase().replace("_", " ");
