// User-added places: list hook, "Add a place" dialog (drop a pin anywhere) and the small place sheet.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CalendarPlus, Crosshair, MapPin, Trash } from "@phosphor-icons/react";
import { PLACE_KINDS, type CreatePlaceBody, type PlaceDTO, type PlaceKind } from "@pw/contracts";
import { Badge, Button, buttonClass, Dialog, Field, Input, Select, Sheet, toast } from "@pw/ui";
import { del, get, post, qs } from "../../lib/api.ts";
import { useErrorText } from "./games-api.ts";
import { PlayMap } from "./LazyMap.tsx";

type Point = { lat: number; lng: number };

export const placeKeys = { near: (a: Point, r: number, q: string) => ["play", "places", a.lat, a.lng, r, q] as const };

export const usePlaces = (a: Point | null, radiusKm: number, q = "") =>
  useQuery({
    queryKey: placeKeys.near(a ?? { lat: 0, lng: 0 }, radiusKm, q),
    queryFn: () => get<PlaceDTO[]>(`/places${qs({ lat: a!.lat, lng: a!.lng, radiusKm, q: q.trim() || undefined })}`),
    enabled: !!a,
    staleTime: 15_000,
  });

export const placeApi = {
  get: (id: string) => get<PlaceDTO>(`/places/${id}`),
  create: (b: CreatePlaceBody) => post<PlaceDTO>("/places", b),
  remove: (id: string) => del<{ deleted: true }>(`/places/${id}`),
};

/** "Add a place": tap the map (or use your location), name it, pick what it is. */
export function AddPlaceDialog({ open, onOpenChange, center, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; center: Point; onCreated?: (p: PlaceDTO) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [pin, setPin] = useState<Point>(center);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PlaceKind>("park");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const useMine = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPin({ lat: p.coords.latitude, lng: p.coords.longitude });
        setLocating(false);
      },
      () => setLocating(false),
      { timeout: 8000 },
    );
  };
  const save = async () => {
    setBusy(true);
    try {
      const p = await placeApi.create({ kind, name: name.trim(), location: pin, address: address.trim() || null });
      void qc.invalidateQueries({ queryKey: ["play", "places"] });
      toast.success(t("v2.places.added", { name: p.name }), { testId: "toast" });
      setName("");
      setAddress("");
      onOpenChange(false);
      onCreated?.(p);
    } catch (e) {
      toast.error(errorText(e), { testId: "toast" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("v2.places.addTitle")}
      description={t("v2.places.addText")}
      closeLabel={t("common:actions.close")}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={name.trim().length < 2} onClick={() => void save()} data-testid="place-save">
            {t("v2.places.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="relative h-[240px] overflow-hidden rounded-md border border-line">
          <PlayMap center={pin} zoom={13} pins={[{ id: "drop", kind: "drop", lat: pin.lat, lng: pin.lng }]} onMapClick={setPin} ariaLabel={t("v2.places.mapLabel")} className="h-full w-full" />
          <p className="pointer-events-none absolute start-3 top-3 rounded-md bg-surface/95 px-2.5 py-1.5 text-sm text-ink">{t("v2.create.where.tapHint")}</p>
        </div>
        <Button variant="ghost" size="sm" className="self-start" iconStart={<Crosshair size={18} />} loading={locating} onClick={useMine}>
          {t("v2.create.where.useLocation")}
        </Button>
        <Field label={t("v2.places.name")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t("v2.places.namePlaceholder")} data-testid="place-new-name" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("v2.places.kindLabel")}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as PlaceKind)} data-testid="place-kind">
              {PLACE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`v2.places.kind.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("v2.places.address")} hint={t("v2.optional")}>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

/** Small sheet for a user-added place pin. "Remove" only for its creator or an admin. */
export function PlaceSheet({ place, onOpenChange }: { place: PlaceDTO | null; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!place) return;
    setBusy(true);
    try {
      await placeApi.remove(place.id);
      void qc.invalidateQueries({ queryKey: ["play", "places"] });
      toast.success(t("v2.places.removed", { name: place.name }), { testId: "toast" });
      setConfirm(false);
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e), { testId: "toast" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Sheet
        open={!!place}
        onOpenChange={onOpenChange}
        title={place?.name ?? ""}
        description={place ? t(`v2.places.kind.${place.kind}`) : undefined}
        closeLabel={t("common:actions.close")}
        footer={
          place ? (
            <div className="flex flex-wrap gap-2">
              <Link to="/play/games/new" search={{ place: place.id }} className={buttonClass({ variant: "primary" })} data-testid="place-start-game">
                <CalendarPlus aria-hidden size={20} />
                {t("v2.places.startHere")}
              </Link>
              {place.canEdit && (
                <Button variant="danger" iconStart={<Trash size={18} />} onClick={() => setConfirm(true)} data-testid="place-remove">
                  {t("v2.places.remove")}
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {place && (
          <div className="flex flex-col gap-2 text-base text-ink" data-testid="place-sheet">
            <p className="flex items-center gap-2">
              <MapPin aria-hidden size={18} className="text-info" />
              {place.address || t("v2.places.noAddress")}
            </p>
            <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
              <Badge tone="info">{t("v2.places.userAdded")}</Badge>
              {place.createdBy && t("v2.places.addedBy", { name: place.createdBy.displayName })}
              {place.distanceKm !== null && <span>{t("v2.km", { n: place.distanceKm })}</span>}
            </p>
          </div>
        )}
      </Sheet>
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("v2.places.removeTitle", { name: place?.name ?? "" })}
        description={t("v2.places.removeText")}
        closeLabel={t("common:actions.close")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void remove()} data-testid="place-remove-confirm">
              {t("v2.places.remove")}
            </Button>
          </>
        }
      />
    </>
  );
}
