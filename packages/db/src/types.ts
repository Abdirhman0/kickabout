import { customType } from "drizzle-orm/pg-core";

export type Point = { lng: number; lat: number };

/** Parse a (E)WKB hex point as returned by PostGIS for geography/geometry columns. */
export function parseWkbPoint(hex: string): Point | null {
  if (!hex) return null;
  const buf = Buffer.from(hex, "hex");
  const le = buf.readUInt8(0) === 1;
  const readU32 = (o: number) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const readF64 = (o: number) => (le ? buf.readDoubleLE(o) : buf.readDoubleBE(o));
  const type = readU32(1);
  let offset = 5;
  if (type & 0x20000000) offset += 4; // SRID present
  if ((type & 0xff) !== 1) return null;
  return { lng: readF64(offset), lat: readF64(offset + 8) };
}

export const toEwkt = (p: Point): string => `SRID=4326;POINT(${p.lng} ${p.lat})`;

/** geography(Point,4326) column; JS value {lng, lat}. */
export const geographyPoint = customType<{ data: Point; driverData: string }>({
  dataType() {
    return "geography"; // SRID 4326 is the geography default; points enforced by toDriver
  },
  toDriver(value: Point): string {
    return toEwkt(value);
  },
  fromDriver(value: string): Point {
    const p = parseWkbPoint(value);
    if (!p) throw new Error("invalid point");
    return p;
  },
});

export const citext = customType<{ data: string }>({
  dataType() {
    return "citext";
  },
});

export const char = (len: number) =>
  customType<{ data: string }>({
    dataType() {
      return `char(${len})`;
    },
  });
