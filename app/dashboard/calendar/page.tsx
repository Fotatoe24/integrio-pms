"use client";

import { useEffect, useState } from "react";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { SkeletonChart } from "@/components/ui/Skeleton";
import UnitCalendar from "@/components/ui/UnitCalendar";

interface Property {
  id: string;
  name: string;
}
interface Booking {
  id: string;
  propertyId: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  stayType: string | null;
  status: string;
}

export default function CalendarPage() {
  const [properties, setProperties] = useState<Property[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    document.title = "Calendar";
    loadData();
  }, []);

  async function loadData() {
    const cached = dashboardCached("calendar");
    if (cached) {
      setProperties(cached.properties);
      setBookings(cached.bookings);
      setLoading(false);
    }
    const data = await dashboardGet("calendar");
    if (data) {
      setProperties(data.properties);
      setBookings(data.bookings);
    }
    setLoading(false);
  }

  return (
    <div>
      <div style={{ marginBottom: 24 }}>
        <h1
          style={{
            fontSize: 24,
            fontWeight: 700,
            color: "var(--brand-text)",
            marginBottom: 4,
          }}
        >
          Unit Availability Calendar
        </h1>
        <p style={{ color: "var(--brand-text-muted)", fontSize: 14 }}>
          View booking density across all units
        </p>
      </div>

      {loading ? (
        <SkeletonChart />
      ) : (
        <UnitCalendar properties={properties} bookings={bookings} />
      )}
    </div>
  );
}
