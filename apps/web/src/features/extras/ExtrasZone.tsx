// Extras tray (PLAN_V2 §5): core features never move; the user drags optional modules from the tray onto the page,
// reorders them and takes them off again. Mouse, touch and keyboard (dnd-kit); layout saved per user (or locally).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, rectSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { DotsSixVertical, Plus, PuzzlePiece, X } from "@phosphor-icons/react";
import type { ExtrasSurface, ModuleId } from "@pw/contracts";
import { Button, cx } from "@pw/ui";
import { useExtrasLayout, useExtrasSync } from "./api.ts";
import { cloneLayout, containerOf, moveAcross, reorderWithin, trayModules, type Containers } from "./layout.ts";
import { MODULES } from "./modules.tsx";

export type ExtrasZoneProps = { surface: ExtrasSurface; gameId?: string };

function ModuleCard({ id, surface, gameId, placed, onAdd, onRemove }: { id: ModuleId; surface: ExtrasSurface; gameId?: string; placed: boolean; onAdd: () => void; onRemove: () => void }) {
  const { t } = useTranslation("extras");
  const s = useSortable({ id });
  const name = t(`module.${id}`);
  return (
    <li
      ref={s.setNodeRef}
      style={{ transform: CSS.Transform.toString(s.transform), transition: s.transition }}
      className={cx("rounded-2xl border border-line bg-surface", s.isDragging && "opacity-40", placed ? "p-4" : "p-3")}
      data-testid={placed ? `extra-${id}` : `tray-${id}`}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          {...s.attributes}
          {...s.listeners}
          className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-md text-ink-muted hover:bg-surface-2 active:cursor-grabbing"
          aria-label={t("zone.move", { name })}
          aria-describedby="extras-dnd-help"
        >
          <DotsSixVertical aria-hidden size={20} weight="bold" />
        </button>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-ink">{name}</h3>
          {!placed && <p className="truncate text-xs text-ink-muted">{t(`moduleDesc.${id}`)}</p>}
        </div>
        {placed ? (
          <button type="button" onClick={onRemove} className="grid size-9 place-items-center rounded-md text-ink-muted hover:bg-surface-2" aria-label={t("zone.remove", { name })} data-testid={`remove-${id}`}>
            <X aria-hidden size={16} />
          </button>
        ) : (
          <Button size="sm" variant="secondary" onClick={onAdd} aria-label={t("tray.addNamed", { name })} data-testid={`add-${id}`}>
            <Plus aria-hidden size={14} />
            {t("tray.add")}
          </Button>
        )}
      </div>
      {placed && <div className="mt-2">{MODULES[id]({ gameId: surface === "gamePage" ? gameId : undefined })}</div>}
    </li>
  );
}

function DropList({ id, children, className }: { id: "zone" | "tray"; children: React.ReactNode; className?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <ul ref={setNodeRef} className={cx(className, isOver && "rounded-2xl ring-2 ring-brand/50")} data-dropzone={id}>
      {children}
    </ul>
  );
}

export function ExtrasZone({ surface, gameId }: ExtrasZoneProps) {
  const { t } = useTranslation("extras");
  useExtrasSync(true);
  const { layout, save } = useExtrasLayout();
  const [trayOpen, setTrayOpen] = useState(false);
  const [drag, setDrag] = useState<Containers | null>(null);
  const [active, setActive] = useState<ModuleId | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  if (!layout) return null;
  const placed = layout.surfaces[surface];
  const base: Containers = { zone: [...placed], tray: trayModules(surface, placed) };
  const view = drag ?? base;

  const commit = (zone: ModuleId[]) => {
    const next = cloneLayout(layout);
    next.surfaces[surface] = zone;
    save(next);
  };
  const add = (id: ModuleId) => commit([...placed.filter((x) => x !== id), id]);
  const remove = (id: ModuleId) => commit(placed.filter((x) => x !== id));

  const onStart = (e: DragStartEvent) => {
    setActive(e.active.id as ModuleId);
    setDrag(base);
  };
  const onOver = (e: DragOverEvent) => {
    if (!e.over || !drag) return;
    const from = containerOf(drag, String(e.active.id));
    const to = containerOf(drag, String(e.over.id)) ?? (e.over.id === "zone" || e.over.id === "tray" ? (e.over.id as "zone" | "tray") : null);
    if (from && to && from !== to) setDrag(moveAcross(drag, e.active.id as ModuleId, String(e.over.id)));
  };
  const onEnd = (e: DragEndEvent) => {
    const cur = drag;
    setActive(null);
    setDrag(null);
    if (!cur || !e.over) return;
    const final = containerOf(cur, String(e.active.id)) === containerOf(cur, String(e.over.id)) ? reorderWithin(cur, e.active.id as ModuleId, String(e.over.id)) : cur;
    if (final.zone.join() !== placed.join()) commit(final.zone);
  };

  const posOf = (id: string | number) => ({ pos: view.zone.indexOf(id as ModuleId) + 1, total: view.zone.length });
  const announcements = {
    onDragStart: ({ active: a }: { active: { id: string | number } }) => t("dnd.start", { name: t(`module.${String(a.id)}`) }),
    onDragOver: ({ active: a, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? t(view.zone.includes(a.id as ModuleId) ? "dnd.overZone" : "dnd.overTray", { name: t(`module.${String(a.id)}`), ...posOf(a.id) }) : undefined,
    onDragEnd: ({ active: a, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? t(view.zone.includes(a.id as ModuleId) ? "dnd.dropZone" : "dnd.dropTray", { name: t(`module.${String(a.id)}`), ...posOf(a.id) }) : undefined,
    onDragCancel: ({ active: a }: { active: { id: string | number } }) => t("dnd.cancel", { name: t(`module.${String(a.id)}`) }),
  };

  return (
    <section aria-label={t("zone.label")} className="flex flex-col gap-3" data-testid={`extras-zone-${surface}`}>
      <p id="extras-dnd-help" className="sr-only">{t("dnd.instructions")}</p>
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
          <PuzzlePiece aria-hidden size={22} weight="duotone" className="text-brand" />
          {t("tray.title")}
        </h2>
        <Button size="sm" variant={trayOpen ? "secondary" : "primary"} onClick={() => setTrayOpen((o) => !o)} aria-expanded={trayOpen} data-testid="extras-open">
          {trayOpen ? t("tray.close") : <><Plus aria-hidden size={16} weight="bold" />{t("tray.open")}</>}
        </Button>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => { setActive(null); setDrag(null); }} accessibility={{ announcements }}>
        {trayOpen && (
          <div className="rounded-2xl border border-dashed border-line-strong bg-surface-2 p-3" data-testid="extras-tray">
            <p className="mb-2 text-xs text-ink-muted">{view.tray.length ? t("tray.description") : t("tray.allPlaced")}</p>
            <SortableContext id="tray" items={view.tray} strategy={rectSortingStrategy}>
              <DropList id="tray" className="grid min-h-14 gap-2 sm:grid-cols-2">
                {view.tray.map((id) => (
                  <ModuleCard key={id} id={id} surface={surface} gameId={gameId} placed={false} onAdd={() => add(id)} onRemove={() => remove(id)} />
                ))}
              </DropList>
            </SortableContext>
          </div>
        )}
        <SortableContext id="zone" items={view.zone} strategy={verticalListSortingStrategy}>
          <DropList id="zone" className="grid min-h-16 gap-3 md:grid-cols-2">
            {view.zone.map((id) => (
              <ModuleCard key={id} id={id} surface={surface} gameId={gameId} placed onAdd={() => add(id)} onRemove={() => remove(id)} />
            ))}
            {!view.zone.length && (
              <li className="col-span-full rounded-2xl border border-dashed border-line p-5 text-center text-sm text-ink-muted">
                {trayOpen ? t("zone.dropHere") : t("zone.empty")}
              </li>
            )}
          </DropList>
        </SortableContext>
        <DragOverlay>{active ? <div className="rounded-2xl border border-brand bg-surface p-3 text-sm font-semibold shadow-lg">{t(`module.${active}`)}</div> : null}</DragOverlay>
      </DndContext>
    </section>
  );
}
