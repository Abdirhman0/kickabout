import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import type { AmTeamSummary, PublicSlot } from "@pw/contracts";
import { Button, LoadingState, cx } from "@pw/ui";
import { useToasts } from "../../lib/stores.ts";
import { api, km, money, useAvailability, useMyPlay, useNearbyTeams, usePitches, usePlayMutation, whenText } from "./api.ts";
import { FieldTabs, Modal, SlotGrid, TeamCrest, inputCls } from "./components.tsx";

type Props = { open: boolean; onOpenChange: (o: boolean) => void; opponent?: AmTeamSummary | null };

/** 4-step challenge composer (§11.7): opponent → pitch (by distance to the midpoint) → free slot → message. */
export function ChallengeComposer({ open, onOpenChange, opponent }: Props) {
  const { t } = useTranslation("play");
  const navigate = useNavigate();
  const push = useToasts((s) => s.push);
  const { data: mine } = useMyPlay(open);
  const myTeam = mine?.team ?? null;
  const [step, setStep] = useState(opponent ? 2 : 1);
  const [opp, setOpp] = useState<AmTeamSummary | null>(opponent ?? null);
  const [pitchId, setPitchId] = useState<string | null>(null);
  const [fieldId, setFieldId] = useState<string>("");
  const [slot, setSlot] = useState<PublicSlot | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (open) {
      setStep(opponent ? 2 : 1);
      setOpp(opponent ?? null);
      setPitchId(null);
      setSlot(null);
      setMessage("");
    }
  }, [open, opponent]);

  const mid = useMemo(() => {
    const a = myTeam?.areaPoint;
    const b = opp?.areaPoint;
    if (!a) return null;
    return b ? { lat: Math.round(((a.lat + b.lat) / 2) * 1000) / 1000, lng: Math.round(((a.lng + b.lng) / 2) * 1000) / 1000 } : a;
  }, [myTeam, opp]);
  const nearby = useNearbyTeams(open && step === 1 && myTeam?.areaPoint ? myTeam.areaPoint : null, 25);
  const pitches = usePitches(open && mid ? mid : null, 25);
  const avail = useAvailability(pitchId);
  useEffect(() => {
    const first = avail.data?.fields[0]?.field.id;
    if (first && !avail.data?.fields.some((f) => f.field.id === fieldId)) setFieldId(first);
  }, [avail.data, fieldId]);

  const send = usePlayMutation(
    () => api.post<{ id: string }>("/am/challenges", { toTeamId: opp!.id, fieldId, slotStart: slot!.startAt, format: avail.data?.fields.find((f) => f.field.id === fieldId)?.field.format ?? "F5", message }),
    {
      onSuccess: () => {
        push({ tone: "turf", title: t("challenge.sent", { team: opp?.name ?? "" }) });
        onOpenChange(false);
        void navigate({ to: "/play" });
      },
    },
  );

  const steps = [t("challenge.step1"), t("challenge.step2"), t("challenge.step3"), t("challenge.step4")];
  const pitch = pitches.data?.find((p) => p.id === pitchId);

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t("challenge.title")} wide>
      {!myTeam || myTeam.myRole !== "leader" ? (
        <p className="text-text-md text-[14px]">{t("challenge.leadersOnly")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <ol className="flex gap-2 text-[12px]" aria-label={t("challenge.steps")}>
            {steps.map((s, i) => (
              <li key={s} className={cx("flex items-center gap-1.5 h-7 px-2 rounded-sm border", step === i + 1 ? "border-turf text-text-hi" : step > i + 1 ? "border-line text-text-md" : "border-line text-text-lo")} aria-current={step === i + 1 ? "step" : undefined}>
                <span className="font-mono" dir="ltr">{i + 1}</span>
                {step > i + 1 && <Check size={12} strokeWidth={1.5} aria-hidden />}
                {s}
              </li>
            ))}
          </ol>

          {step === 1 && (
            <div>
              {nearby.isLoading && <LoadingState label={t("common:state.loading")} />}
              <ul className="divide-y divide-line border border-line rounded-md">
                {(nearby.data ?? []).filter((x) => !x.isMine).map((x) => (
                  <li key={x.id}>
                    <button type="button" onClick={() => { setOpp(x); setStep(2); }} className="w-full flex items-center gap-3 px-3 h-12 hover:bg-bg-2 text-start">
                      <TeamCrest team={x} size={28} />
                      <span className="flex-1 truncate">{x.name}</span>
                      <span className="text-text-md text-[12px]">{x.homeLabel} · {t("units.km", { n: km(x.distanceKm ?? 0) })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {step >= 2 && opp && (
            <div className="flex items-center gap-3 text-[13px] text-text-md">
              <TeamCrest team={myTeam} size={24} />
              <span className="text-text-hi">{myTeam.name}</span>
              <span className="font-display uppercase">{t("match.vs")}</span>
              <TeamCrest team={opp} size={24} />
              <span className="text-text-hi">{opp.name}</span>
            </div>
          )}

          {step === 2 && (
            <div>
              <p className="text-[12px] text-text-lo mb-2">{t("challenge.pitchHint")}</p>
              {pitches.isLoading && <LoadingState label={t("common:state.loading")} />}
              <ul className="divide-y divide-line border border-line rounded-md">
                {(pitches.data ?? []).map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={!p.isClaimed}
                      onClick={() => { setPitchId(p.id); setSlot(null); setStep(3); }}
                      className="w-full flex items-center gap-3 px-3 h-12 hover:bg-bg-2 text-start disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span className="flex-1 truncate text-text-hi">{p.name}</span>
                      <span className="text-[12px] text-text-md">{p.areaLabel}</span>
                      <span className="font-mono text-[12px] text-text-md" dir="ltr">{p.formats.join(" ")}</span>
                      <span className="text-[12px] text-text-md w-16 text-end">{t("units.km", { n: km(p.distanceKm) })}</span>
                      <span className="text-[12px] w-28 text-end">{p.isClaimed ? (p.freeSlotCount !== null ? t("pitch.freeToday", { count: p.freeSlotCount }) : "") : <span className="text-text-lo">{t("pitch.phoneOnly")}</span>}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {step === 3 && (
            <div>
              {avail.isLoading && <LoadingState label={t("common:state.loading")} />}
              {avail.data && (
                <>
                  <FieldTabs fields={avail.data.fields.map((f) => f.field)} value={fieldId} onChange={(id) => { setFieldId(id); setSlot(null); }} />
                  <SlotGrid data={avail.data} fieldId={fieldId} selected={slot?.startAt} onSelect={setSlot} compact />
                </>
              )}
            </div>
          )}

          {step === 4 && slot && pitch && (
            <div className="flex flex-col gap-3">
              <div className="border border-line rounded-md p-3 text-[13px] grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <span className="text-text-lo">{t("challenge.pitch")}</span>
                <span>{pitch.name} · {avail.data?.fields.find((f) => f.field.id === fieldId)?.field.name}</span>
                <span className="text-text-lo">{t("challenge.when")}</span>
                <span>{whenText(slot.startAt, pitch.timezone)}</span>
                <span className="text-text-lo">{t("challenge.price")}</span>
                <span>{money(slot.priceMinor, slot.currency)} <span className="text-text-lo">· {t("pitch.payAtVenue")}</span></span>
              </div>
              <label className="flex flex-col gap-1 text-[13px] text-text-md">
                {t("challenge.message")}
                <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={280} rows={3} className={cx(inputCls, "h-auto py-2")} placeholder={t("challenge.messagePlaceholder")} />
              </label>
            </div>
          )}

          <div className="flex justify-between pt-2 border-t border-line">
            <Button variant="ghost" onClick={() => (step > 1 ? setStep(step - 1) : onOpenChange(false))}>
              {step > 1 ? t("common:actions.back") : t("common:actions.cancel")}
            </Button>
            {step === 3 && (
              <Button variant="primary" disabled={!slot} onClick={() => setStep(4)}>
                {t("common:actions.next")}
              </Button>
            )}
            {step === 4 && (
              <Button variant="primary" disabled={send.isPending} onClick={() => send.mutate(undefined)} data-testid="send-challenge">
                {t("challenge.send")}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
