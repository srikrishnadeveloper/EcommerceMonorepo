// Centralized image URL utility for the admin dashboard
// This ensures all image paths are correctly resolved to the backend API

// API base URL for images (without /api suffix)
const apiBase = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL)
  ? import.meta.env.VITE_API_BASE_URL.replace(/\/api$/, '')
  : '';

export const IMAGE_BASE_URL = apiBase;

// Placeholder image path — deliberately base-relative: it is resolved through
// the same logic as everything else, so it can never double-prefix the base.
export const PLACEHOLDER_IMAGE = '/images/placeholder.svg';

// Relative paths must resolve under the backend's /images/ surface — the
// backend serves ONLY /images/:filename, so a bare filename or root-anchored
// path 404s. Same reconciliation as the storefront (production bug class).
const resolveImagePath = (p: string): string => {
  if (p.startsWith('http://') || p.startsWith('https://') || p.startsWith('data:')) return p;
  if (p.startsWith('/images/')) return `${IMAGE_BASE_URL}${p}`;
  if (p.startsWith('/')) return `${IMAGE_BASE_URL}/images${p}`;
  return `${IMAGE_BASE_URL}/images/${p}`;
};

/**
 * Helper to get full image URL from a relative path
 * @param imagePath - The image path (can be relative like /images/photo.jpg or absolute URL)
 * @param fallback - Optional fallback image path (defaults to placeholder)
 * @returns Full URL to the image
 */
export const getImageUrl = (imagePath: string | undefined | null, fallback: string = PLACEHOLDER_IMAGE): string => {
  // If no path provided, resolve the fallback itself — the pre-fix code
  // re-prefixed IMAGE_BASE_URL onto a fallback that already contained it,
  // producing base+base+/images/placeholder.svg whenever VITE_API_BASE_URL
  // was set (i.e. in the production build env).
  if (!imagePath || imagePath.trim() === '') {
    return resolveImagePath(fallback);
  }
  return resolveImagePath(imagePath);
};

/**
 * Check if an image URL is valid (not empty or placeholder-like)
 * @param imagePath - The image path to check
 * @returns true if the image path appears to be a real image
 */
export const hasValidImage = (imagePath: string | undefined | null): boolean => {
  if (!imagePath || imagePath.trim() === '') return false;
  if (imagePath === PLACEHOLDER_IMAGE) return false;
  return true;
};

export default getImageUrl;
