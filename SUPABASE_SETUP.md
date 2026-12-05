# Supabase cloud login setup

The site remains in local-only mode until Supabase is configured. To enable per-account cloud sync:

1. Create a Supabase project and open its SQL Editor.
2. Run the contents of `supabase-schema.sql` to create the private per-user data table and row-level security policies.
3. In Project Settings > API, copy the Project URL and the public anon/publishable key into `supabase-config.js` as `url` and `anonKey`.
4. In Authentication > URL Configuration, set the Site URL to `https://tiffanysharky-cyber.github.io/exam/` and add `https://tiffanysharky-cyber.github.io/exam/**` to the allowed Redirect URLs.
5. In Authentication > Providers > Email, keep email/password enabled. Email confirmation can remain enabled; new users will need to confirm their address before signing in.
6. Publish the updated site. Users can create an account with their email and password, then sign in on another device to retrieve their own notes, unfamiliar flags, mistakes, exam history, and custom photos.

The public anon/publishable key is intended for browser use. Never put a `service_role` or secret key in this site. The table's row-level security policies ensure a signed-in user can only read or change the row whose `user_id` matches their authenticated Supabase ID.

On the first sign-in on a browser, the site asks whether to import the old unscoped localStorage records into that account. Only the first account on that browser is offered this migration. Later accounts start with their own cloud data; backup JSON import remains available.