-- A device an operator has approved. Type and serial are what it calls itself,
-- e.g. co2-ampel and the number on its sticker.
create table device (
  id integer primary key generated always as identity,
  type text not null,
  serial text not null,
  -- SHA-256 of the key it sends with every request; null once it was revoked
  key_hash bytea unique,
  unique (type, serial)
);

-- A device that asks to be approved. Anyone can ask, under any name, so this
-- is kept apart from the devices.
create table registration (
  key_hash bytea primary key,
  type text not null,
  serial text not null,
  first_contact timestamptz not null default now(),
  last_contact timestamptz not null default now()
);

-- Where a device was from when on, so that old readings keep their old room
create table device_location (
  device_id integer not null references device,
  since timestamptz not null default now(),
  room text not null,
  primary key (device_id, since)
);

-- One column for every measurement that more than one kind of device may have;
-- a device sends the ones it knows. Anything else goes into extra.
create table reading (
  device_id integer not null references device,
  time timestamptz not null default now(),
  co2_ppm real,
  temperature real, -- °C
  humidity real, -- % relative
  pressure real, -- hPa, at the device, not at sea level
  extra jsonb,
  primary key (device_id, time)
);
