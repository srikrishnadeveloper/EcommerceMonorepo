// Centralized image URL utility for the frontend
// This ensures all image paths are correctly resolved to the backend API

// API base URL for images (without /api suffix)
// Uses VITE_API_BASE_URL (consistent with dataService.ts)
export const IMAGE_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/api\/?$/, '');

// Placeholder image path
export const PLACEHOLDER_IMAGE = '/images/placeholder.svg';

/**
 * Helper to get full image URL from a relative path
 * @param imagePath - The image path (can be relative like /images/photo.jpg or absolute URL)
 * @param fallback - Optional fallback image path (defaults to placeholder)
 * @returns Full URL to the image
 */
// Path resolution rules, in order:
//  - absolute URLs and data: URIs pass through untouched
//  - /images/-prefixed paths hit the backend image service (product images
//    live in the database and are served only under that prefix)
//  - root-anchored paths WITHOUT the /images/ prefix are repo-static assets:
//    vite's publicDir exposes the repo images/ directory contents at the
//    server root, so /hero-1.webp resolves statically. Routing them through
//    the backend prefix 404s — the static variants do not exist in the
//    database (verified in production 2026-12-21).
//  - bare filenames are backend database images and get the prefix.
const resolveImagePath = (p: string): string => {
  if (p.startsWith('http://') || p.startsWith('https://') || p.startsWith('data:')) return p;
  if (p.startsWith('/images/')) return `${IMAGE_BASE_URL}${p}`;
  if (p.startsWith('/')) return p;
  return `${IMAGE_BASE_URL}/images/${p}`;
};

export const getImageUrl = (imagePath: string | undefined | null, fallback: string = PLACEHOLDER_IMAGE): string => {
  // Resolve the fallback itself too — a bare-filename custom fallback
  // previously concatenated without a slash (base + 'custom.png').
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


/**
 * onError handler for <img> tags: swaps a broken image (deleted file, 404,
 * dead backend path) for the placeholder instead of the browser's broken-image
 * icon. Guarded against looping if the placeholder itself is missing.
 */
export const handleImageError = (event: { currentTarget: HTMLImageElement }): void => {
  const img = event.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = PLACEHOLDER_IMAGE;
};

export default getImageUrl;
