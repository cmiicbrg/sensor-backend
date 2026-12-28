-- The role the server connects with and everything it may do. This file runs
-- after the migrations, every time: it takes all rights away and gives back
-- the ones listed at the end. A migration therefore never grants anything,
-- and a new table is out of the server's reach until it is listed here.

do $$ begin
  create role sensor_backend_server;
exception when duplicate_object then null;
end $$;
alter role sensor_backend_server with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls;

do $$ begin
  execute format('revoke all on database %I from public, sensor_backend_server', current_database());
  execute format('grant connect on database %I to sensor_backend_server', current_database());
end $$;

revoke all on schema public from public, sensor_backend_server;
revoke all on all tables in schema public from public, sensor_backend_server;
revoke all on all sequences in schema public from public, sensor_backend_server;
revoke all on all routines in schema public from public, sensor_backend_server;

grant usage on schema public to sensor_backend_server;

-- The server checks at its start that the database fits its release
grant select on schema_migration to sensor_backend_server;

-- The operator's commands (src/cli.ts) use this role, too
grant select, insert, delete, update (last_contact) on registration to sensor_backend_server;
grant select, insert, update (key_hash) on device to sensor_backend_server;

-- Only ever added: whoever takes over the app cannot change the past, nor
-- move a device in the past, which would give its old readings another room
grant select, insert (device_id, room) on device_location to sensor_backend_server;
grant select, insert on reading to sensor_backend_server;
