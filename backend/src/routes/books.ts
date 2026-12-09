import { Router, type Request } from 'express';
import { verifyBook } from '../repositories/bookRepository.js';
import {
  createBookListing,
  createWantBookListing,
  createWantBookListingFromListing,
  listAllBookListings,
  listHomeBookListings,
  listPublicBookListings,
  listUserBookListings,
  renewBookListing,
  toggleBookListingInterest,
  type BookListing,
  type BookListingDelivery,
  type BookListingCondition,
  type BookListingType,
  type BookListingAvailability,
  type BookListingSort,
  type BookListingShippingPayer,
  type PublicBookListingFilters,
  listPersonalBookRelations,
  type PersonalBookRelationsFilters,
  type PersonalBookRelationsTab,
  type PublicationConsents,
  hasExactActiveBookListing,
  deleteBookListing,
  updateBookListingEditorial,
  type PublicationEditorialStatus,
} from '../repositories/bookListingRepository.js';
import {
  searchBooksApiResults,
  checkBookExists,
} from '../services/openLibrary.js';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth.js';
import jwt, { type Algorithm } from 'jsonwebtoken';
import {
  getPublicationById,
  updatePublication,
  type PublicationUpdateInput,
  type PublicationStatus,
  type PublicationImageUpdate,
  resolvePublicationStatus,
} from '../services/bookListings.js';
import { isValidImageReference } from '../services/mediaValidation.js';
import { normalizeIsbn } from '../services/isbn.js';
import { validateEditorialText } from '../services/editorialValidation.js';
import { recordAnalyticsEvent } from '../repositories/analyticsRepository.js';
import {
  asyncHandler,
  logPublicError,
  publicErrorResponse,
} from '../utils/publicErrors.js';

const router = Router();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const filters = parseCatalogFilters(_req.query);
    if (!filters) {
      return res.status(400).json({
        error: 'InvalidFields',
        message: 'books.errors.invalid_filters',
      });
    }
    const viewerId = await getOptionalViewerId(_req);
    const scope = queryText(_req.query.scope);
    if (scope && scope !== 'all') {
      return res.status(400).json({
        error: 'InvalidFields',
        message: 'books.errors.invalid_filters',
      });
    }
    if (scope === 'all') {
      const result = await listAllBookListings(filters, viewerId);
      return res.json({
        items: result.items.map(toPublicBookListing),
        page: result.page,
      });
    }
    const listings = await listPublicBookListings(filters, viewerId);
    res.json(listings.map(toPublicBookListing));
  })
);

router.get(
  '/home',
  asyncHandler(async (req, res) => {
    const pagination = parseHomePagination(req.query);
    if (!pagination) {
      return res.status(400).json({
        error: 'InvalidFields',
        message: 'books.errors.invalid_filters',
      });
    }
    try {
      const viewerId = await getOptionalViewerId(req);
      const result = await listHomeBookListings(viewerId, pagination);
      return res.json({
        items: result.items.map(toPublicBookListing),
        page: result.page,
      });
    } catch (error) {
      logPublicError('Failed to load home book recommendations', error);
      return res.status(500).json({
        error: 'HomeBooksQueryFailed',
        message: 'books.errors.query_failed',
      });
    }
  })
);

router.get(
  '/search',
  asyncHandler(async (req, res) => {
    try {
      const raw = req.query.q ?? req.query.query;
      const value = Array.isArray(raw) ? raw[0] : raw;
      if (
        raw !== undefined &&
        (typeof value !== 'string' || (Array.isArray(raw) && raw.length > 1))
      ) {
        return res.status(400).json({
          error: 'ValidationError',
          message: 'books.errors.query_required',
        });
      }
      const q = typeof value === 'string' ? value.trim() : '';

      if (!q || q.length > MAX_CATALOG_FILTER_LENGTH) {
        return res.status(400).json({
          error: 'ValidationError',
          message: q
            ? 'books.errors.query_too_long'
            : 'books.errors.query_required',
        });
      }

      const results = await searchBooksApiResults(q);
      return res.json(results);
    } catch (error) {
      logPublicError('Open Library search failed', error);
      const response = publicErrorResponse(error, {
        status: 502,
        code: 'BookSearchUnavailable',
        key: 'books.errors.search_unavailable',
      });
      return res.status(response.status).json(response.body);
    }
  })
);

router.post(
  '/',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }

    const validation = validatePublishRequest(req.body);
    if ('error' in validation) {
      return res.status(validation.status).json(validation.error);
    }

    const { metadata, images, offer, draft, type, cornerId, consents } =
      validation.data;

    if (
      type === 'offer' &&
      (await hasExactActiveBookListing({
        userId: req.user.id,
        type,
        title: metadata.title,
        author: metadata.author,
        isbn: metadata.isbn,
      }))
    ) {
      return res.status(409).json({
        error: 'DuplicatePublication',
        message: 'books.errors.duplicate',
      });
    }

    let verified: boolean;
    try {
      verified = await checkBookExists({
        isbn: metadata.isbn || undefined,
        title: metadata.title || undefined,
        author: metadata.author || undefined,
      });
    } catch {
      verified = false;
    }

    if (type === 'want') {
      const result = await createWantBookListing({
        userId: req.user.id,
        book: {
          title: metadata.title,
          author: metadata.author,
          isbn: metadata.isbn,
          publisher: metadata.publisher,
          publishedYear: metadata.year,
          verified,
          language: metadata.language,
          format: metadata.format,
          coverUrl: metadata.coverUrl,
        },
        notes: offer.notes,
        availability: offer.availability,
        consents,
      });
      if (result.kind === 'duplicate') {
        return res.status(409).json({
          error: 'DuplicateWant',
          message: 'books.errors.want_duplicate',
        });
      }
      await recordAnalyticsEvent({
        eventType: 'listing_published',
        actorId: req.user.id,
        entityType: 'listing',
        entityId: String(result.listing.id),
        idempotencyKey: `listing-published:${result.listing.id}`,
      });
      return res.status(201).json(toUserBookListing(result.listing));
    }

    const listing = await createBookListing({
      userId: req.user.id,
      book: {
        title: metadata.title,
        author: metadata.author,
        isbn: metadata.isbn,
        publisher: metadata.publisher,
        publishedYear: metadata.year,
        verified,
        language: metadata.language,
        format: metadata.format,
        coverUrl: metadata.coverUrl,
      },
      type,
      condition: offer.condition,
      notes: offer.notes,
      sale: offer.sale,
      donation: offer.donation,
      trade: offer.trade,
      priceAmount: offer.priceAmount,
      priceCurrency: offer.priceCurrency,
      tradePreferences: offer.tradePreferences,
      availability: offer.availability,
      isDraft: draft,
      cornerId,
      delivery: offer.delivery,
      images: images.map((image, index) => ({
        url: image.url,
        source: image.source,
        isPrimary: image.isPrimary ?? index === 0,
      })),
      consents,
    });

    await recordAnalyticsEvent({
      eventType: 'listing_published',
      actorId: req.user.id,
      entityType: 'listing',
      entityId: String(listing.id),
      idempotencyKey: `listing-published:${listing.id}`,
    });

    res.status(201).json(toUserBookListing(listing));
  })
);

router.get(
  '/mine',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }
    const listings = await listUserBookListings(req.user.id);
    res.json(listings.map(toUserBookListing));
  })
);

router.get(
  '/relations',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }

    const filters = parsePersonalRelationsFilters(req.query);
    if (!filters) {
      return res.status(400).json({
        error: 'InvalidFields',
        message: 'books.errors.invalid_filters',
      });
    }

    try {
      const result = await listPersonalBookRelations(req.user.id, filters);
      return res.json({
        items: result.items.map(toPersonalBookListing),
        page: result.page,
        counts: result.counts,
      });
    } catch (error) {
      logPublicError('Failed to load personal book relations', error, {
        userId: req.user.id,
      });
      return res.status(500).json({
        error: 'PersonalBooksQueryFailed',
        message: 'books.errors.query_failed',
      });
    }
  })
);

router.post(
  '/:id/interest',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    const result = await toggleBookListingInterest(id, req.user.id);
    if (result.kind === 'not_found') {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    if (result.kind === 'forbidden') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'books.errors.interest_own',
      });
    }
    return res.json({
      listingId: String(id),
      interested: result.interested,
    });
  })
);

router.post(
  '/:id/want',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    const result = await createWantBookListingFromListing(id, req.user.id);
    if (result.kind === 'not_found') {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    if (result.kind === 'forbidden') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'books.errors.want_own',
      });
    }
    if (result.kind === 'duplicate') {
      return res.status(409).json({
        error: 'DuplicateWant',
        message: 'books.errors.want_duplicate',
      });
    }
    return res.status(201).json(toUserBookListing(result.listing));
  })
);

router.post(
  '/:id/renew',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    const listing = await renewBookListing(id, req.user.id);
    if (!listing) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    return res.json(toUserBookListing(listing));
  })
);

router.post(
  '/:id/verify',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'books.errors.admin_required',
      });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    const book = await verifyBook(id);
    if (!book) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    return res.json(book);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }

    const viewerId = await getOptionalViewerId(req);
    const publication = await getPublicationById(id, viewerId);
    if (!publication) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }

    return res.json(publication);
  })
);

router.delete(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user)
      return res
        .status(401)
        .json({ error: 'Unauthorized', message: 'auth.errors.unauthorized' });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res
        .status(404)
        .json({ error: 'NotFound', message: 'books.errors.not_found' });
    const result = await deleteBookListing(id, req.user.id);
    if (result === 'not_found')
      return res
        .status(404)
        .json({ error: 'NotFound', message: 'books.errors.not_found' });
    if (result === 'forbidden')
      return res
        .status(403)
        .json({ error: 'Forbidden', message: 'books.errors.not_owner' });
    if (result === 'reserved')
      return res
        .status(409)
        .json({ error: 'Conflict', message: 'books.errors.delete_reserved' });
    return res.status(204).send();
  })
);

router.put(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }

    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }

    const validation = validatePublicationUpdate(req.body);
    if ('error' in validation) {
      return res.status(validation.status).json(validation.error);
    }

    const result = await updatePublication(id, req.user.id, validation.data);

    if (result.kind === 'not_found') {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }

    if (result.kind === 'forbidden') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'books.errors.not_owner',
      });
    }

    if (result.kind === 'invalid_transition') {
      return res.status(409).json({
        error: 'Conflict',
        message: 'books.errors.invalid_status_transition',
      });
    }

    return res.json(result.publication);
  })
);

router.patch(
  '/:id/editorial',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'auth.errors.unauthorized',
      });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'books.errors.editorial_admin_required',
      });
    }

    const id = Number(req.params.id);
    const status = req.body?.status as PublicationEditorialStatus;
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !EDITORIAL_STATUSES.includes(status)
    ) {
      return res.status(422).json({
        error: 'InvalidFields',
        message: 'books.errors.editorial_status_invalid',
      });
    }
    const reason = optionalString(req.body?.reason);
    if ((status === 'needs_correction' || status === 'rejected') && !reason) {
      return res.status(422).json({
        error: 'MissingFields',
        message: 'books.errors.editorial_reason_required',
      });
    }

    const publication = await updateBookListingEditorial(
      id,
      status,
      status === 'approved' || status === 'pending' ? null : reason
    );
    if (!publication) {
      return res.status(404).json({
        error: 'NotFound',
        message: 'books.errors.not_found',
      });
    }
    return res.json(toUserBookListing(publication));
  })
);

type ValidationError = {
  status: number;
  error: { error: string; message: string };
};

type ValidatedPublishData = {
  metadata: {
    title: string;
    author: string | null;
    publisher: string | null;
    year: number | null;
    language: string | null;
    format: string | null;
    isbn: string | null;
    coverUrl: string | null;
  };
  images: Array<{ url: string; source: string | null; isPrimary?: boolean }>;
  offer: {
    sale: boolean;
    donation: boolean;
    trade: boolean;
    priceAmount: number | null;
    priceCurrency: string | null;
    condition: BookListingCondition | null;
    tradePreferences: string[];
    notes: string | null;
    availability: BookListingAvailability;
    delivery: BookListingDelivery;
  };
  draft: boolean;
  type: BookListingType;
  cornerId: string | null;
  consents: PublicationConsents;
};

const ALLOWED_CONDITIONS: readonly BookListingCondition[] = [
  'new',
  'very_good',
  'good',
  'acceptable',
];
const ALLOWED_AVAILABILITIES: readonly BookListingAvailability[] = [
  'public',
  'private',
];
const ALLOWED_TYPES: readonly BookListingType[] = ['offer', 'want'];
const ALLOWED_SORTS: readonly BookListingSort[] = [
  'recent',
  'nearby',
  'price_asc',
  'price_desc',
];
const ALLOWED_SHIPPING_PAYERS: readonly BookListingShippingPayer[] = [
  'owner',
  'requester',
  'split',
];
const ALLOWED_PUBLICATION_STATUSES: readonly PublicationStatus[] = [
  'available',
  'reserved',
  'completed',
  'sold',
  'exchanged',
  'draft',
];
const EDITORIAL_STATUSES: readonly PublicationEditorialStatus[] = [
  'pending',
  'needs_correction',
  'approved',
  'rejected',
];
const ALLOWED_IMAGE_SOURCES: readonly PublicationImageUpdate['source'][] = [
  'cover',
  'upload',
];
const MAX_PUBLICATION_IMAGES = 6;
const MAX_CATALOG_FILTER_LENGTH = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function queryText(value: unknown): string | undefined {
  if (Array.isArray(value)) return queryText(value[0]);
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text || undefined;
}

function hasOversizedCatalogFilter(query: Request['query']): boolean {
  const keys = [
    'q',
    'text',
    'author',
    'isbn',
    'topic',
    'interest',
    'language',
    'condition',
    'type',
    'status',
    'sort',
  ];
  return keys.some((key) => {
    const value = query[key];
    const values = Array.isArray(value) ? value : [value];
    return values.some(
      (candidate) =>
        typeof candidate === 'string' &&
        candidate.trim().length > MAX_CATALOG_FILTER_LENGTH
    );
  });
}

function queryNumber(value: unknown): number | undefined {
  const text = queryText(value);
  if (!text) return undefined;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
}

function queryBoolean(value: unknown): boolean | undefined | null {
  const text = queryText(value)?.toLowerCase();
  if (!text) return undefined;
  if (text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  return null;
}

function parseCatalogFilters(
  query: Request['query']
): PublicBookListingFilters | null {
  if (hasOversizedCatalogFilter(query)) return null;
  const trade = queryBoolean(query.trade);
  const sale = queryBoolean(query.sale);
  const donation = queryBoolean(query.donation);
  if ([trade, sale, donation].some((value) => value === null)) return null;

  const filters: PublicBookListingFilters = {
    text: queryText(query.q ?? query.text),
    author: queryText(query.author),
    isbn: queryText(query.isbn),
    topic: queryText(query.topic),
    interest: queryText(query.interest),
    language: queryText(query.language),
    condition: queryText(
      query.condition
    ) as PublicBookListingFilters['condition'],
    type: queryText(query.type) as PublicBookListingFilters['type'],
    status: queryText(query.status) as PublicBookListingFilters['status'],
    trade: trade ?? undefined,
    sale: sale ?? undefined,
    donation: donation ?? undefined,
    sort: queryText(query.sort) as PublicBookListingFilters['sort'],
    limit: queryNumber(query.limit),
    offset: queryNumber(query.offset),
    latitude: queryNumber(query.latitude),
    longitude: queryNumber(query.longitude),
    radiusKm: queryNumber(query.radiusKm),
  };
  if (
    filters.limit !== undefined &&
    (!Number.isSafeInteger(filters.limit) ||
      filters.limit < 1 ||
      filters.limit > 100)
  )
    return null;
  if (
    filters.offset !== undefined &&
    (!Number.isSafeInteger(filters.offset) || filters.offset < 0)
  )
    return null;
  if (filters.type !== undefined && !ALLOWED_TYPES.includes(filters.type))
    return null;
  if (
    filters.condition !== undefined &&
    !ALLOWED_CONDITIONS.includes(filters.condition)
  )
    return null;
  if (filters.sort !== undefined && !ALLOWED_SORTS.includes(filters.sort))
    return null;
  if (
    filters.status !== undefined &&
    !ALLOWED_PUBLICATION_STATUSES.includes(filters.status as PublicationStatus)
  )
    return null;
  const coordinates = [filters.latitude, filters.longitude, filters.radiusKm];
  if (
    coordinates.some((value) => value !== undefined) &&
    coordinates.some((value) => value === undefined)
  )
    return null;
  if (filters.radiusKm !== undefined && filters.radiusKm <= 0) return null;
  return filters;
}

function parsePersonalRelationsFilters(
  query: Request['query']
): PersonalBookRelationsFilters | null {
  const tab = queryText(query.tab) as PersonalBookRelationsTab | undefined;
  const allowedTabs: readonly PersonalBookRelationsTab[] = [
    'all',
    'trade',
    'sale',
    'seeking',
  ];
  if (tab !== undefined && !allowedTabs.includes(tab)) return null;

  const numericKeys = ['limit', 'offset', 'latitude', 'longitude', 'radiusKm'];
  if (
    numericKeys.some((key) => {
      const raw = queryText(query[key]);
      return raw !== undefined && queryNumber(raw) === undefined;
    })
  ) {
    return null;
  }

  const filters = parseCatalogFilters(query);
  if (!filters) return null;
  return { ...filters, tab: tab ?? 'all' };
}

function parseHomePagination(
  query: Request['query']
): { limit?: number; offset?: number } | null {
  const limit = queryNumber(query.limit);
  const offset = queryNumber(query.offset);
  if (
    limit !== undefined &&
    (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
  ) {
    return null;
  }
  if (offset !== undefined && (!Number.isSafeInteger(offset) || offset < 0)) {
    return null;
  }
  return { limit, offset };
}

function optionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidImageUrl(value: string): boolean {
  return isValidImageReference(value);
}

function hasValidImageCount(images: unknown[]): boolean {
  return images.length <= MAX_PUBLICATION_IMAGES;
}

async function getOptionalViewerId(req: Request): Promise<number | undefined> {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    return undefined;
  }
  const jwtAlgorithm = (process.env.JWT_ALGORITHM || 'HS256') as Algorithm;
  const token = parseCookies(req.headers.cookie).sessionToken;
  if (!token) {
    return undefined;
  }
  try {
    const payload = jwt.verify(token, jwtSecret, {
      algorithms: [jwtAlgorithm],
    }) as { id: number };
    return typeof payload.id === 'number' ? payload.id : undefined;
  } catch {
    return undefined;
  }
}

function parseCookies(header?: string): Record<string, string> {
  if (!header) return {};
  return header.split(';').reduce<Record<string, string>>((acc, pair) => {
    const [key, ...rest] = pair.trim().split('=');
    try {
      acc[key] = decodeURIComponent(rest.join('='));
    } catch {
      acc[key] = rest.join('='); // fallback to raw value if decoding fails
    }
    return acc;
  }, {});
}

function invalidUpdateError(): ValidationError {
  return {
    status: 400,
    error: { error: 'InvalidFields', message: 'books.errors.invalid_update' },
  };
}

function validatePublicationUpdate(
  body: unknown
): { data: PublicationUpdateInput } | ValidationError {
  if (!isRecord(body)) {
    return invalidUpdateError();
  }

  const data: PublicationUpdateInput = {};

  if (body.title !== undefined) {
    if (typeof body.title !== 'string') {
      return invalidUpdateError();
    }
    const title = body.title.trim();
    if (title.length === 0) {
      return invalidUpdateError();
    }
    data.title = title;
  }

  if (body.author !== undefined) {
    if (body.author === null) {
      data.author = null;
    } else if (typeof body.author === 'string') {
      data.author = body.author.trim().length > 0 ? body.author.trim() : null;
    } else {
      return invalidUpdateError();
    }
  }

  if (body.publisher !== undefined) {
    if (body.publisher === null) {
      data.publisher = null;
    } else if (typeof body.publisher === 'string') {
      data.publisher =
        body.publisher.trim().length > 0 ? body.publisher.trim() : null;
    } else {
      return invalidUpdateError();
    }
  }

  if (body.language !== undefined) {
    if (body.language === null) {
      data.language = null;
    } else if (typeof body.language === 'string') {
      data.language =
        body.language.trim().length > 0 ? body.language.trim() : null;
    } else {
      return invalidUpdateError();
    }
  }

  if (body.format !== undefined) {
    if (body.format === null) {
      data.format = null;
    } else if (typeof body.format === 'string') {
      data.format = body.format.trim().length > 0 ? body.format.trim() : null;
    } else {
      return invalidUpdateError();
    }
  }

  if (body.isbn !== undefined) {
    if (body.isbn === null) {
      data.isbn = null;
    } else if (typeof body.isbn === 'string') {
      const input = body.isbn.trim();
      if (input.length === 0) {
        data.isbn = null;
      } else {
        const normalized = normalizeIsbn(input);
        if (!normalized) {
          return {
            status: 400,
            error: {
              error: 'InvalidFields',
              message: 'books.errors.invalid_isbn',
            },
          };
        }
        data.isbn = normalized;
      }
    } else {
      return invalidUpdateError();
    }
  }

  if (body.consents !== undefined) {
    const consentsResult = parsePublicationConsents(body.consents, false);
    if ('error' in consentsResult) {
      return consentsResult;
    }
    data.consents = consentsResult.data;
  }

  if (body.year !== undefined) {
    if (body.year === null) {
      data.year = null;
    } else if (typeof body.year === 'number' && Number.isFinite(body.year)) {
      data.year = Math.trunc(body.year);
    } else if (typeof body.year === 'string') {
      const parsed = Number(body.year);
      if (!Number.isFinite(parsed)) {
        return invalidUpdateError();
      }
      data.year = Math.trunc(parsed);
    } else {
      return invalidUpdateError();
    }
  }

  if (body.condition !== undefined) {
    if (typeof body.condition !== 'string') {
      return invalidUpdateError();
    }
    if (!ALLOWED_CONDITIONS.includes(body.condition as BookListingCondition)) {
      return invalidUpdateError();
    }
    data.condition = body.condition as BookListingCondition;
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string') {
      return invalidUpdateError();
    }
    if (
      !ALLOWED_PUBLICATION_STATUSES.includes(body.status as PublicationStatus)
    ) {
      return invalidUpdateError();
    }
    data.status = body.status as PublicationStatus;
  }

  if (body.notes !== undefined) {
    if (body.notes === null) {
      data.notes = null;
    } else if (typeof body.notes === 'string') {
      data.notes = body.notes.trim().length > 0 ? body.notes.trim() : null;
    } else {
      return invalidUpdateError();
    }
  }

  if (body.cornerId !== undefined) {
    if (body.cornerId === null) {
      data.cornerId = null;
    } else if (typeof body.cornerId === 'string') {
      const corner = body.cornerId.trim();
      data.cornerId = corner.length > 0 ? corner : null;
    } else {
      return invalidUpdateError();
    }
  }

  if (body.images !== undefined) {
    if (!Array.isArray(body.images)) {
      return invalidUpdateError();
    }
    if (!hasValidImageCount(body.images)) {
      return invalidUpdateError();
    }
    const images: PublicationImageUpdate[] = [];
    for (const entry of body.images) {
      if (!isRecord(entry)) {
        return invalidUpdateError();
      }
      const url = optionalString(entry.url);
      if (!url || !isValidImageUrl(url)) {
        return invalidUpdateError();
      }
      const sourceRaw = typeof entry.source === 'string' ? entry.source : '';
      const source = sourceRaw.trim().toLowerCase();
      if (
        !ALLOWED_IMAGE_SOURCES.includes(
          source as PublicationImageUpdate['source']
        )
      ) {
        return invalidUpdateError();
      }
      const image: PublicationImageUpdate = {
        url,
        source: source as PublicationImageUpdate['source'],
      };
      if (entry.isPrimary !== undefined) {
        if (typeof entry.isPrimary !== 'boolean') {
          return invalidUpdateError();
        }
        image.isPrimary = entry.isPrimary;
      }
      images.push(image);
    }
    data.images = images;
  }

  if (body.offer !== undefined) {
    if (!isRecord(body.offer)) {
      return invalidUpdateError();
    }
    const offerData: NonNullable<PublicationUpdateInput['offer']> = {};
    const offerRaw = body.offer as Record<string, unknown>;

    if (offerRaw.sale !== undefined) {
      if (typeof offerRaw.sale !== 'boolean') {
        return invalidUpdateError();
      }
      offerData.sale = offerRaw.sale;
    }

    if (offerRaw.donation !== undefined) {
      if (typeof offerRaw.donation !== 'boolean') {
        return invalidUpdateError();
      }
      offerData.donation = offerRaw.donation;
    }

    if (offerRaw.trade !== undefined) {
      if (typeof offerRaw.trade !== 'boolean') {
        return invalidUpdateError();
      }
      offerData.trade = offerRaw.trade;
    }

    if (offerRaw.price !== undefined) {
      if (offerRaw.price === null) {
        offerData.price = null;
      } else if (isRecord(offerRaw.price)) {
        const priceRecord = offerRaw.price as Record<string, unknown>;
        const amount = priceRecord.amount;
        const currencyRaw = priceRecord.currency;
        if (
          typeof amount !== 'number' ||
          !Number.isFinite(amount) ||
          amount <= 0
        ) {
          return invalidUpdateError();
        }
        if (
          typeof currencyRaw !== 'string' ||
          currencyRaw.trim().length === 0
        ) {
          return invalidUpdateError();
        }
        offerData.price = {
          amount,
          currency: currencyRaw.trim().toUpperCase(),
        };
      } else {
        return invalidUpdateError();
      }
    }

    if (offerRaw.tradePreferences !== undefined) {
      if (!Array.isArray(offerRaw.tradePreferences)) {
        return invalidUpdateError();
      }
      const preferences: string[] = [];
      for (const pref of offerRaw.tradePreferences) {
        const value = optionalString(pref);
        if (value) {
          preferences.push(value);
        }
      }
      offerData.tradePreferences = preferences;
    }

    if (offerRaw.availability !== undefined) {
      if (typeof offerRaw.availability !== 'string') {
        return invalidUpdateError();
      }
      if (
        !ALLOWED_AVAILABILITIES.includes(
          offerRaw.availability as BookListingAvailability
        )
      ) {
        return invalidUpdateError();
      }
      offerData.availability = offerRaw.availability as BookListingAvailability;
    }

    if (offerRaw.delivery !== undefined) {
      if (!isRecord(offerRaw.delivery)) {
        return invalidUpdateError();
      }
      const deliveryRecord = offerRaw.delivery as Record<string, unknown>;
      const delivery: NonNullable<
        NonNullable<PublicationUpdateInput['offer']>['delivery']
      > = {};
      if (deliveryRecord.nearBookCorner !== undefined) {
        if (typeof deliveryRecord.nearBookCorner !== 'boolean') {
          return invalidUpdateError();
        }
        delivery.nearBookCorner = deliveryRecord.nearBookCorner;
      }
      if (deliveryRecord.inPerson !== undefined) {
        if (typeof deliveryRecord.inPerson !== 'boolean') {
          return invalidUpdateError();
        }
        delivery.inPerson = deliveryRecord.inPerson;
      }
      if (deliveryRecord.shipping !== undefined) {
        if (typeof deliveryRecord.shipping !== 'boolean') {
          return invalidUpdateError();
        }
        delivery.shipping = deliveryRecord.shipping;
      }
      if (deliveryRecord.shippingPayer !== undefined) {
        if (deliveryRecord.shippingPayer === null) {
          delivery.shippingPayer = null;
        } else if (typeof deliveryRecord.shippingPayer === 'string') {
          if (
            !ALLOWED_SHIPPING_PAYERS.includes(
              deliveryRecord.shippingPayer as BookListingShippingPayer
            )
          ) {
            return invalidUpdateError();
          }
          delivery.shippingPayer =
            deliveryRecord.shippingPayer as BookListingShippingPayer;
        } else {
          return invalidUpdateError();
        }
      }
      if (Object.keys(delivery).length > 0) {
        offerData.delivery = delivery;
      }
    }

    if (Object.keys(offerData).length > 0) {
      data.offer = offerData;
    }
  }

  const editorialError = validateEditorialText(
    [
      data.title ?? '',
      data.author ?? '',
      data.publisher ?? '',
      data.notes ?? '',
    ],
    'books'
  );
  if (editorialError) {
    return {
      status: 422,
      error: { error: 'EditorialRejected', message: editorialError },
    };
  }

  return { data };
}

function toUserBookListing(listing: BookListing) {
  const status = resolvePublicationStatus(listing);
  return {
    id: String(listing.id),
    title: listing.title,
    author: listing.author ?? '',
    coverUrl: listing.coverUrl,
    condition: listing.condition ?? undefined,
    status,
    bookListingStatus: status,
    isForSale: listing.sale,
    price: listing.sale ? listing.priceAmount : null,
    priceCurrency: listing.sale ? listing.priceCurrency : null,
    isForTrade: listing.trade,
    tradePreferences: listing.tradePreferences,
    isSeeking: listing.isSeeking,
    isForDonation: listing.donation,
    availability: listing.availability,
    delivery: listing.delivery,
    notes: listing.notes ?? undefined,
    cornerId: listing.cornerId ?? undefined,
    publisher: listing.metadata.publisher ?? undefined,
    year: listing.metadata.publishedYear ?? undefined,
    language: listing.metadata.language ?? undefined,
    format: listing.metadata.format ?? undefined,
    isbn: listing.metadata.isbn ?? undefined,
    draft: listing.isDraft,
    editorialStatus: listing.editorialStatus,
    editorialReason: listing.editorialReason ?? undefined,
    type: listing.type,
  };
}

function toPersonalBookListing(listing: BookListing) {
  return {
    ...toUserBookListing(listing),
    ownerId: String(listing.userId),
    ownerName: listing.ownerName,
  };
}

function toPublicBookListing(listing: BookListing) {
  const status = resolvePublicationStatus(listing);
  return {
    id: String(listing.id),
    title: listing.title,
    author: listing.author ?? '',
    coverUrl: listing.coverUrl,
    condition: listing.condition ?? undefined,
    status,
    bookListingStatus: status,
    type: listing.type,
    isForSale: listing.sale,
    price: listing.sale ? listing.priceAmount : null,
    priceCurrency: listing.sale ? listing.priceCurrency : null,
    isForTrade: listing.trade,
    isSeeking: listing.isSeeking,
    isForDonation: listing.donation,
    isInterested: listing.isInterested ?? false,
    ownerId: String(listing.userId),
    ownerName: listing.ownerName,
  };
}

function validatePublishRequest(
  body: unknown
): { data: ValidatedPublishData } | ValidationError {
  if (!isRecord(body)) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.metadata_required',
      },
    };
  }

  const metadataRaw = body.metadata;
  if (!isRecord(metadataRaw)) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.metadata_required',
      },
    };
  }

  const title = optionalString(metadataRaw.title);
  if (!title) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.metadata_title_required',
      },
    };
  }

  const author = optionalString(metadataRaw.author);
  const publisher = optionalString(metadataRaw.publisher);
  const language = optionalString(metadataRaw.language);
  const format = optionalString(metadataRaw.format);
  const isbnInput = optionalString(metadataRaw.isbn);
  const isbn = isbnInput ? normalizeIsbn(isbnInput) : null;
  if (isbnInput && !isbn) {
    return {
      status: 400,
      error: {
        error: 'InvalidFields',
        message: 'books.errors.invalid_isbn',
      },
    };
  }
  let coverUrl = optionalString(metadataRaw.coverUrl);

  const draft = typeof body.draft === 'boolean' ? body.draft : false;
  const consentsResult = parsePublicationConsents(body.consents, !draft);
  if ('error' in consentsResult) {
    return consentsResult;
  }
  const consents = consentsResult.data;
  let type: BookListingType = 'offer';
  if (typeof body.type === 'string') {
    const normalized = body.type.trim().toLowerCase();
    if (!ALLOWED_TYPES.includes(normalized as BookListingType)) {
      return {
        status: 400,
        error: {
          error: 'InvalidFields',
          message: 'books.errors.invalid_type',
        },
      };
    }
    type = normalized as BookListingType;
  }
  const cornerId = optionalString(body.cornerId) ?? null;

  const rawYear = metadataRaw.year ?? metadataRaw.publishedYear;
  let year: number | null = null;
  if (typeof rawYear === 'number' && Number.isFinite(rawYear)) {
    year = Math.trunc(rawYear);
  } else if (typeof rawYear === 'string') {
    const parsed = Number(rawYear);
    if (Number.isFinite(parsed)) {
      year = Math.trunc(parsed);
    }
  }

  const imagesRaw = body.images;
  const images: Array<{
    url: string;
    source: string | null;
    isPrimary?: boolean;
  }> = [];
  if (imagesRaw !== undefined) {
    if (!Array.isArray(imagesRaw)) {
      return {
        status: 400,
        error: {
          error: 'InvalidFields',
          message: 'books.errors.invalid_image',
        },
      };
    }
    if (!hasValidImageCount(imagesRaw)) {
      return {
        status: 400,
        error: {
          error: 'InvalidFields',
          message: 'books.errors.invalid_image',
        },
      };
    }
    for (const entry of imagesRaw) {
      if (!isRecord(entry)) {
        return {
          status: 400,
          error: {
            error: 'InvalidFields',
            message: 'books.errors.invalid_image',
          },
        };
      }
      const url = optionalString(entry.url);
      if (!url || !isValidImageUrl(url)) {
        return {
          status: 400,
          error: {
            error: 'InvalidFields',
            message: 'books.errors.invalid_image',
          },
        };
      }
      const source = optionalString(entry.source);
      if (
        source !== null &&
        !ALLOWED_IMAGE_SOURCES.includes(
          source.toLowerCase() as PublicationImageUpdate['source']
        )
      ) {
        return {
          status: 400,
          error: {
            error: 'InvalidFields',
            message: 'books.errors.invalid_image',
          },
        };
      }
      const isPrimary =
        typeof entry.isPrimary === 'boolean' ? entry.isPrimary : undefined;
      images.push({
        url,
        source: source ? source.toLowerCase() : null,
        isPrimary,
      });
    }
  }

  if (!coverUrl && images.length > 0) {
    coverUrl = images[0].url;
  }
  if (coverUrl && !isValidImageUrl(coverUrl)) {
    return {
      status: 400,
      error: {
        error: 'InvalidFields',
        message: 'books.errors.invalid_image',
      },
    };
  }
  if (type === 'offer' && !coverUrl && images.length === 0) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.image_required',
      },
    };
  }

  if (type === 'want') {
    const editorialError = validateEditorialText(
      [title, author ?? '', publisher ?? '', optionalString(body.notes) ?? ''],
      'books'
    );
    if (editorialError) {
      return {
        status: 422,
        error: { error: 'EditorialRejected', message: editorialError },
      };
    }
    return {
      data: {
        metadata: {
          title,
          author,
          publisher,
          year,
          language,
          format,
          isbn,
          coverUrl,
        },
        images,
        offer: {
          sale: false,
          donation: false,
          trade: false,
          priceAmount: null,
          priceCurrency: null,
          condition: null,
          tradePreferences: [],
          notes: optionalString(body.notes),
          availability: 'public',
          delivery: {
            nearBookCorner: false,
            inPerson: false,
            shipping: false,
            shippingPayer: null,
          },
        },
        draft,
        type,
        cornerId: null,
        consents,
      },
    };
  }

  const offerRaw = body.offer;
  if (!isRecord(offerRaw)) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.offer_required',
      },
    };
  }

  const sale = offerRaw.sale === true;
  const donation = offerRaw.donation === true;
  const trade = offerRaw.trade === true;
  if (!sale && !donation && !trade) {
    return {
      status: 400,
      error: {
        error: 'InvalidFields',
        message: 'books.errors.offer_modes_required',
      },
    };
  }

  const conditionRaw = offerRaw.condition;
  if (typeof conditionRaw !== 'string') {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.condition_required',
      },
    };
  }
  if (!ALLOWED_CONDITIONS.includes(conditionRaw as BookListingCondition)) {
    return {
      status: 400,
      error: {
        error: 'InvalidFields',
        message: 'books.errors.invalid_condition',
      },
    };
  }
  const condition = conditionRaw as BookListingCondition;

  const tradePreferencesRaw = offerRaw.tradePreferences;
  const tradePreferences: string[] = Array.isArray(tradePreferencesRaw)
    ? tradePreferencesRaw
        .map((value) => optionalString(value))
        .filter((value): value is string => value !== null)
    : [];

  const notes = optionalString(offerRaw.notes);

  const availabilityRaw = optionalString(offerRaw.availability) ?? 'public';
  if (
    !ALLOWED_AVAILABILITIES.includes(availabilityRaw as BookListingAvailability)
  ) {
    return {
      status: 400,
      error: {
        error: 'InvalidFields',
        message: 'books.errors.invalid_availability',
      },
    };
  }
  const availability = availabilityRaw as BookListingAvailability;

  const deliveryRaw = offerRaw.delivery;
  if (!isRecord(deliveryRaw)) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.delivery_required',
      },
    };
  }

  const nearBookCorner = deliveryRaw.nearBookCorner === true;
  const inPerson = deliveryRaw.inPerson === true;
  const shipping = deliveryRaw.shipping === true;
  let shippingPayer: BookListingShippingPayer | null = null;
  if (shipping) {
    if (typeof deliveryRaw.shippingPayer !== 'string') {
      return {
        status: 400,
        error: {
          error: 'MissingFields',
          message: 'books.errors.shipping_payer_required',
        },
      };
    }
    if (
      !ALLOWED_SHIPPING_PAYERS.includes(
        deliveryRaw.shippingPayer as BookListingShippingPayer
      )
    ) {
      return {
        status: 400,
        error: {
          error: 'InvalidFields',
          message: 'books.errors.invalid_shipping_payer',
        },
      };
    }
    shippingPayer = deliveryRaw.shippingPayer as BookListingShippingPayer;
  } else if (
    typeof deliveryRaw.shippingPayer === 'string' &&
    ALLOWED_SHIPPING_PAYERS.includes(
      deliveryRaw.shippingPayer as BookListingShippingPayer
    )
  ) {
    shippingPayer = deliveryRaw.shippingPayer as BookListingShippingPayer;
  }

  let priceAmount: number | null = null;
  let priceCurrency: string | null = null;
  if (sale) {
    if (!isRecord(offerRaw.price)) {
      return {
        status: 400,
        error: {
          error: 'MissingFields',
          message: 'books.errors.price_required',
        },
      };
    }
    const amount = offerRaw.price.amount;
    const currency = offerRaw.price.currency;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return {
        status: 400,
        error: {
          error: 'InvalidFields',
          message: 'books.errors.invalid_price',
        },
      };
    }
    if (typeof currency !== 'string' || currency.trim().length === 0) {
      return {
        status: 400,
        error: {
          error: 'MissingFields',
          message: 'books.errors.price_required',
        },
      };
    }
    priceAmount = Number(amount);
    priceCurrency = currency.trim().toUpperCase();
  }

  const editorialError = validateEditorialText(
    [title, author ?? '', publisher ?? '', notes ?? ''],
    'books'
  );
  if (editorialError) {
    return {
      status: 422,
      error: { error: 'EditorialRejected', message: editorialError },
    };
  }

  return {
    data: {
      metadata: {
        title,
        author,
        publisher,
        year,
        language,
        format,
        isbn,
        coverUrl,
      },
      images,
      offer: {
        sale,
        donation,
        trade,
        priceAmount,
        priceCurrency,
        condition,
        tradePreferences,
        notes,
        availability,
        delivery: {
          nearBookCorner,
          inPerson,
          shipping,
          shippingPayer,
        },
      },
      draft,
      type,
      cornerId,
      consents,
    },
  };
}

function parsePublicationConsents(
  value: unknown,
  required: boolean
): { data: PublicationConsents } | ValidationError {
  if (value === undefined && !required) {
    return { data: { content: true, image: true, rules: true } };
  }

  if (!isRecord(value)) {
    return {
      status: 400,
      error: {
        error: 'MissingFields',
        message: 'books.errors.consent_required',
      },
    };
  }

  const content = value.content;
  const image = value.image;
  const rules = value.rules;
  if (
    (content !== undefined && typeof content !== 'boolean') ||
    (image !== undefined && typeof image !== 'boolean') ||
    (rules !== undefined && typeof rules !== 'boolean')
  ) {
    return {
      status: 400,
      error: {
        error: 'InvalidFields',
        message: 'books.errors.consent_required',
      },
    };
  }

  const consents = {
    content: content === true,
    image: image === true,
    rules: rules === true,
  };
  if (required && !consents.content) {
    return {
      status: 400,
      error: {
        error: 'MissingConsent',
        message: 'books.errors.consent_required',
      },
    };
  }
  if (required && (!consents.image || !consents.rules)) {
    return {
      status: 400,
      error: {
        error: 'MissingConsent',
        message: 'books.errors.consent_required',
      },
    };
  }

  return { data: consents };
}

export default router;
