# Local dataset and defense walkthrough

This is a development-only dataset for studying EntreLibros with the real
frontend, API, PostgreSQL and PostGIS. It is not a migration and it is not
production content.

## Lifecycle

```bash
npm run migrate
npm run seed:local
npm run seed:local:verify
npm run seed:local:cleanup
```

The seed is idempotent and owns the explicit local-demo accounts from
`test@entrelibros.com` through `elena@entrelibros.com`. It never truncates the database. The cleanup removes seeded users,
their owned listings, social records, conversations, drafts, agreements,
notifications, analytics events and fixed seed corners. Shared bibliographic
rows are retained when their provenance cannot be distinguished safely.

The wrapper also ensures the operational bot account before it loads the
removable walkthrough. That account is system seed data, not a schema migration
or an extra demo profile: it is intentionally retained by cleanup so existing
bot conversations cannot be deleted accidentally.

The scripts refuse test, E2E and production-like database names before opening
a write connection. The thirteen seeded accounts share the local-only password
`Demo123!`; change or delete them before sharing a development database.

## What is persisted

- 13 human profiles with aliases, interests, Spanish language, neighborhood
  visibility and public profile-photo references.
- 30 ISBN-keyed bibliographic books with Open Library cover references selected
  for the matching title and author. Some images depict another edition or
  language; the sample ISBN and publication metadata have not been verified.
- 39 public offer, sale and want listings, each with an Open Library cover,
  a contextual image and, when
  applicable, a book-corner relationship.
- 12 demonstration corners with approximate PostGIS points, rules, schedules
  and illustrative photos. Four fictional examples cover Triana and Alameda
  in Seville, and Nueva Córdoba and Güemes in Córdoba, Argentina. Their
  addresses and schedules are fictional; the photos are not of those places.
- Mutual follows, stories, likes and comments used by discovery and privacy
  queries.
- A conversation between every pair of demo profiles (78 total), with book
  attachments, example swap bubbles and private drafts. Re-running the seed
  preserves existing drafts and read positions. Expired demo listings are
  renewed for 30 days when the dataset is loaded again.
- Proposed, confirmed, completed and cancelled agreement journeys, including
  versions, items, acceptances, events, outcomes and notifications.
- Twelve agreement journeys and six analytics events covering publication, contact, agreement and outcome
  states.

## Five real-mode walkthroughs

1. **Architecture**: open `frontend/src/App.tsx`, follow the route to a page,
   inspect its API client, then follow the matching route, service/repository
   and SQL in `backend/src`.
2. **Publish a book**: log in as a seeded user, open the publish modal, select a
   book, and follow `POST /api/books` to the books route and listing repository.
3. **Find a corner**: open Map, move the viewport, and inspect `GET /api/map`.
   The response uses PostGIS and returns approximate public locations; it never
   exposes the stored exact point as a public profile field.
4. **Exchange**: open a seeded conversation, inspect a persisted draft, send a
   message, create an agreement and accept a version. Reload the page to see
   history and notification state survive; Socket.IO only distributes rows that
   were already committed through HTTP.
5. **Security**: compare a public profile projection with the owner profile,
   then inspect a blocked relationship. Authorization, ownership, blocks and
   public projections are enforced by backend queries, not by fixture data.

## Image policy

Seeded URLs are public HTTPS references only. They contain no tokens, personal
addresses or private coordinates. If an external provider is unavailable, the
existing `/logo.svg` or cover fallback is expected; a missing image must not
turn into a fake persisted object.
