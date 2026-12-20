-- Recompute bookings.starts_at independent of the session time zone (UTC timestamp of the IST wall time).
UPDATE "bookings" SET "starts_at" =
  ((("booking_date"::timestamp
    + make_interval(mins => (
        CASE
          WHEN upper("booking_time") ~ '^\s*\d{1,2}:\d{2}\s*(AM|PM)\s*$' THEN
            (((substring("booking_time" from '^\s*(\d{1,2}):')::int) % 12)
              + CASE WHEN upper("booking_time") ~ 'PM' THEN 12 ELSE 0 END) * 60
            + substring("booking_time" from ':(\d{2})')::int
          WHEN "booking_time" ~ '^\s*\d{1,2}:\d{2}\s*$' THEN
            substring("booking_time" from '^\s*(\d{1,2}):')::int * 60 + substring("booking_time" from ':(\d{2})')::int
          ELSE 0
        END)::int)
  ) AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC');
