import { Request, Response } from 'express';
import {
  CatalogueStore,
  isInstitutionCategory,
  searchProgrammes,
  suggestInstitutions,
} from '../services/academic-catalogue-submissions.service';
import { mongoCatalogueStore } from '../services/academic-catalogue.store';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseLimit(value: unknown, fallback: number, max: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return null;
  return Math.min(parsed, max);
}

export function createAcademicSearchController(deps: { store?: CatalogueStore } = {}) {
  const store = deps.store || mongoCatalogueStore;

  async function institutionSuggestions(req: Request, res: Response) {
    try {
      const countryCode = text(req.query.countryCode).toUpperCase();
      const category = text(req.query.category);
      const q = text(req.query.q);
      const limit = parseLimit(req.query.limit, 10, 20);

      if (!/^[A-Z]{2}$/.test(countryCode)) {
        return res.status(400).json({ message: 'A valid two-letter countryCode is required', code: 'INVALID_COUNTRY_CODE' });
      }
      if (!isInstitutionCategory(category)) {
        return res.status(400).json({ message: 'A valid institution category is required', code: 'INVALID_CATEGORY' });
      }
      if (q.length < 2 || q.length > 80 || limit === null) {
        return res.status(400).json({ message: 'Invalid search query or result limit', code: 'INVALID_QUERY' });
      }

      const result = await suggestInstitutions(store, { countryCode, category, q, limit });
      return res.status(200).json(result);
    } catch (error) {
      console.error('[AcademicCatalogue] Institution suggestion error:', error);
      return res.status(500).json({ message: 'Failed to search institutions' });
    }
  }

  async function programmeSearch(req: Request, res: Response) {
    try {
      const q = text(req.query.q);
      const limit = parseLimit(req.query.limit, 15, 30);
      if (q.length < 2 || q.length > 80 || limit === null) {
        return res.status(400).json({ message: 'Invalid search query or result limit', code: 'INVALID_QUERY' });
      }
      const programmes = await searchProgrammes(store, { q, limit });
      return res.status(200).json({ programmes });
    } catch (error) {
      console.error('[AcademicCatalogue] Programme search error:', error);
      return res.status(500).json({ message: 'Failed to search programmes' });
    }
  }

  return { institutionSuggestions, programmeSearch };
}

const controller = createAcademicSearchController();
export const institutionSuggestions = controller.institutionSuggestions;
export const programmeSearch = controller.programmeSearch;
