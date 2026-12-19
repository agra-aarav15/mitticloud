// Pure helpers for PhotosPanel filtering and lightbox navigation.

export function filterPhotos(photos, filter = 'all') {
  if (!Array.isArray(photos)) return []
  if (filter === 'favorites') return photos.filter((p) => Boolean(p && p.favorite))
  return photos
}

export function stepLightboxIndex(list, currentPath, delta) {
  if (!Array.isArray(list) || list.length === 0) return null
  const idx = list.findIndex((p) => p && p.path === currentPath)
  if (idx === -1) return list[0]
  const nextIdx = (idx + delta + list.length) % list.length
  return list[nextIdx]
}
