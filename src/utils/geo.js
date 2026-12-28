function isValidCoordPair(lng, lat) {
  const nLng = Number(lng);
  const nLat = Number(lat);
  return (
    Number.isFinite(nLng) &&
    Number.isFinite(nLat) &&
    nLng >= -180 &&
    nLng <= 180 &&
    nLat >= -90 &&
    nLat <= 90 &&
    !(nLng === 0 && nLat === 0)
  );
}

function toGeoPoint(lng, lat) {
  if (!isValidCoordPair(lng, lat)) return undefined;
  return {
    type: 'Point',
    coordinates: [Number(lng), Number(lat)],
  };
}

function haversineDistanceKm(coordA, coordB) {
  if (!coordA || !coordB || coordA.length !== 2 || coordB.length !== 2) return null;
  const [lon1, lat1] = coordA.map(Number);
  const [lon2, lat2] = coordB.map(Number);
  if (!isValidCoordPair(lon1, lat1) || !isValidCoordPair(lon2, lat2)) return null;

  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

function formatApproxDistance(km) {
  if (km === null || km === undefined || !Number.isFinite(km)) return null;
  if (km < 1) return '< 1 km away';
  if (km < 10) return `${km.toFixed(1)} km away`;
  return `${Math.round(km)} km away`;
}

module.exports = {
  isValidCoordPair,
  toGeoPoint,
  haversineDistanceKm,
  formatApproxDistance,
};
