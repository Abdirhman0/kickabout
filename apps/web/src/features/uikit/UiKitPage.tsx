// /dev/ui — visual QA surface for the Kickabout kit (VITE_DEV_TOOLS builds only). Every component, rendered side by
// side in the light and dark theme, in LTR or RTL. Sample copy is demo data (dev-only page, not translated).
import { lazy, Suspense, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Bell, Gear, Plus, ShareNetwork, SoccerBall, UsersThree } from "@phosphor-icons/react";
import {
  AvatarStack,
  Avatar,
  Badge,
  BrandMark,
  Button,
  Calendar,
  Card,
  Chip,
  CoachMark,
  Combobox,
  DatePicker,
  Dialog,
  EmptyState,
  Field,
  GeneratedCrest,
  IconButton,
  Input,
  LanguageSwitcher,
  LiveDot,
  MatchRow,
  PlayerRow,
  ProgressMeter,
  ReplayBadge,
  ScoreBlock,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  SkeletonText,
  Stepper,
  Tabs,
  TeamCrest,
  Textarea,
  ThemeToggle,
  TimePicker,
  toast,
  Toggle,
  Wordmark,
  type ThemePref,
} from "@pw/ui";
import { Page } from "../../shell/Page.tsx";

const MapPinPicker = lazy(() => import("../onboarding/MapPinPicker.tsx"));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-ink-muted">{title}</h2>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </section>
  );
}

const AREAS = [
  { value: "salmiya", label: "Salmiya", hint: "2.1 km" },
  { value: "hawalli", label: "Hawalli", hint: "4.0 km" },
  { value: "jabriya", label: "Jabriya", hint: "5.3 km" },
  { value: "kadikoy", label: "Kadıköy" },
];
const PEOPLE = ["Salem Al-Ali", "Ada Lovelace", "Mert Yılmaz", "Noura K", "Omar F", "Lina S", "Yusuf D", "Huda M"].map((name) => ({ name }));

function Gallery({ locale, dir }: { locale: string; dir: "ltr" | "rtl" }) {
  const [view, setView] = useState<"list" | "timeline" | "globe">("list");
  const [theme, setTheme] = useState<ThemePref>("system");
  const [lang, setLang] = useState("en");
  const [area, setArea] = useState<string | null>("salmiya");
  const [date, setDate] = useState<Date | null>(new Date());
  const [time, setTime] = useState<string | null>("19:30");
  const [on, setOn] = useState(true);
  const [chip, setChip] = useState(true);
  const [step, setStep] = useState(1);
  const [count, setCount] = useState(8);
  const [goals, setGoals] = useState(2);
  return (
    <div className="flex flex-col gap-8">
      <Section title="Brand">
        <Wordmark name="Kickabout" size={36} />
        <BrandMark size={48} />
        <BrandMark size={24} />
      </Section>
      <Section title="Button">
        <Button variant="primary" iconStart={<Plus size={20} />}>Create game</Button>
        <Button variant="brand">Join</Button>
        <Button>Share link</Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger">Remove player</Button>
        <Button variant="primary" loading>Saving</Button>
        <Button variant="primary" size="sm">Small</Button>
        <Button variant="primary" size="lg">Large</Button>
        <Button disabled>Disabled</Button>
      </Section>
      <Section title="IconButton">
        <IconButton label="Notifications" icon={<Bell size={22} />} />
        <IconButton label="Settings" icon={<Gear size={22} />} variant="secondary" />
        <IconButton label="Share" icon={<ShareNetwork size={22} />} variant="primary" />
        <IconButton label="Add" icon={<Plus size={20} />} variant="brand" size="sm" />
      </Section>
      <Section title="Fields">
        <div className="grid w-full gap-4 sm:grid-cols-2">
          <Field label="Game name" hint="Shown on the invite">
            <Input placeholder="Thursday beach kickabout" />
          </Field>
          <Field label="Max players" error="Pick between 4 and 22">
            <Input inputMode="numeric" defaultValue="40" />
          </Field>
          <Field label="Format">
            <Select defaultValue="5">
              <option value="5">5-a-side</option>
              <option value="7">7-a-side</option>
              <option value="11">11-a-side</option>
            </Select>
          </Field>
          <Field label="Area">
            <Combobox options={AREAS} value={area} onChange={setArea} emptyText="No area with that name" placeholder="Search areas" />
          </Field>
          <Field label="Note" optional="optional" className="sm:col-span-2">
            <Textarea placeholder="Bring white and dark shirts" />
          </Field>
          <Field label="Day">
            <DatePicker value={date} onChange={setDate} locale={locale} placeholder="Pick a day" />
          </Field>
          <Field label="Kick-off">
            <TimePicker value={time} onChange={setTime} placeholder="Pick a time" />
          </Field>
        </div>
        <div className="w-full max-w-md">
          <Toggle checked={on} onChange={setOn} label="Updates about my games" description="Joins, leaves and changes" />
        </div>
      </Section>
      <Section title="Calendar (week start from locale)">
        <Card className="p-2">
          <Calendar value={date} onChange={setDate} locale={locale} />
        </Card>
      </Section>
      <Section title="SegmentedControl / ThemeToggle / LanguageSwitcher">
        <SegmentedControl
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: "list", label: "List" },
            { value: "timeline", label: "Timeline" },
            { value: "globe", label: "Globe" },
          ]}
        />
        <ThemeToggle value={theme} onChange={setTheme} labels={{ group: "Theme", system: "Auto", light: "Light", dark: "Dark" }} size="sm" />
        <LanguageSwitcher label="Language" value={lang} onChange={setLang} options={[{ code: "en", label: "English" }, { code: "tr", label: "Türkçe" }, { code: "ar", label: "العربية" }]} />
        <div className="w-full max-w-sm">
          <LanguageSwitcher variant="list" label="Language" value={lang} onChange={setLang} options={[{ code: "en", label: "English" }, { code: "ar", label: "العربية" }]} />
        </div>
      </Section>
      <Section title="Tabs">
        <Tabs
          dir={dir}
          label="Game"
          className="w-full"
          items={[
            { value: "players", label: "Players", content: <p className="text-ink-muted">8 in, 2 spots left.</p> },
            { value: "requests", label: "Requests", content: <p className="text-ink-muted">3 people asked to join.</p> },
            { value: "details", label: "Details", content: <p className="text-ink-muted">Salmiya beach by the flag.</p> },
          ]}
        />
      </Section>
      <Section title="Card">
        <Card className="w-64 p-4">
          <p className="font-semibold">Default card</p>
          <p className="text-sm text-ink-muted">White on paper, one soft shadow.</p>
        </Card>
        <Card interactive className="w-64 p-4">
          <p className="font-semibold">Interactive card</p>
          <p className="text-sm text-ink-muted">Hover lifts, press settles.</p>
        </Card>
        <Card tone="sunk" className="w-64 p-4">
          <p className="font-semibold">Sunk card</p>
          <p className="text-sm text-ink-muted">For grouped controls.</p>
        </Card>
      </Section>
      <Section title="Badge / Chip / Live">
        <Badge tone="live" icon={<LiveDot />}>Live</Badge>
        <Badge tone="brand">Casual</Badge>
        <Badge tone="action">2 spots left</Badge>
        <Badge tone="info">Invite only</Badge>
        <Badge tone="success">Full</Badge>
        <Badge tone="warning">Hot afternoon</Badge>
        <Badge tone="danger">Cancelled</Badge>
        <Badge>Neutral</Badge>
        <ReplayBadge />
        <Chip selected={chip} onClick={() => setChip(!chip)}>Free spots</Chip>
        <Chip onClick={() => {}}>Tonight</Chip>
        <Chip tone="info" onRemove={() => {}} removeLabel="Remove filter">5-a-side</Chip>
      </Section>
      <Section title="Avatar / AvatarStack / TeamCrest">
        <Avatar name="Salem Al-Ali" />
        <Avatar name="سالم العلي" size={48} />
        <Avatar name="Mert Yılmaz" size={32} />
        <AvatarStack people={PEOPLE} label="8 players" />
        <TeamCrest name="Salmiya Sunsets" shortName="SAL" size={40} />
        <TeamCrest name="Hawalli Hawks" shortName="HAW" size={40} />
        <TeamCrest name="Real Madrid" logoUrl="/not-there.png" shortName="RMA" size={40} />
        <GeneratedCrest seed="Jabriya Juniors" code="JAB" size={40} />
      </Section>
      <Section title="Skeleton">
        <div className="flex w-full max-w-md items-center gap-3">
          <Skeleton className="size-11" rounded="full" />
          <SkeletonText lines={2} className="flex-1" />
        </div>
      </Section>
      <Section title="EmptyState">
        <Card className="w-full p-5">
          <EmptyState
            className="py-0"
            icon={<SoccerBall size={24} weight="duotone" />}
            title="No games near you yet"
            text="Start one — it takes about 30 seconds."
            action={<Button variant="primary">Create game</Button>}
          />
        </Card>
      </Section>
      <Section title="Stepper">
        <div className="w-full">
          <Stepper label="Create game" steps={["When", "Where", "Who", "Details"]} current={step} />
        </div>
        <Button size="sm" onClick={() => setStep((step + 1) % 4)}>Next step</Button>
      </Section>
      <Section title="ProgressMeter">
        <div className="flex w-full max-w-md flex-col gap-3">
          <ProgressMeter value={count} max={10} unit="in" label={`${count} of 10 players in`} />
          <ProgressMeter value={10} max={10} unit="in" label="10 of 10 players in" size="sm" />
          <ProgressMeter value={14} max={30} unit="in" label="14 of 30 players in" size="sm" />
        </div>
        <Button size="sm" onClick={() => setCount(count >= 10 ? 0 : count + 1)}>+1 player</Button>
      </Section>
      <Section title="PlayerRow">
        <Card className="w-full divide-y divide-line px-4">
          <PlayerRow name="Salem Al-Ali" meta="Organizer · Salmiya" badges={<Badge tone="brand">Organizer</Badge>} trailing={<Button size="sm" variant="ghost">Message</Button>} />
          <PlayerRow name="Mert Yılmaz" meta="Midfield" trailing={<Button size="sm" variant="danger">Remove</Button>} />
        </Card>
      </Section>
      <Section title="MatchRow">
        <Card className="w-full divide-y divide-line overflow-hidden">
          <MatchRow home={{ name: "Arsenal", shortName: "ARS" }} away={{ name: "Chelsea", shortName: "CHE" }} homeGoals={goals} awayGoals={1} state="live" status="67'" />
          <MatchRow home={{ name: "Galatasaray", shortName: "GAL" }} away={{ name: "Fenerbahçe", shortName: "FEN" }} homeGoals={null} awayGoals={null} state="scheduled" status="Today" kickoff="20:00" />
          <MatchRow home={{ name: "Al Qadsia", shortName: "QAD" }} away={{ name: "Kuwait SC", shortName: "KUW" }} homeGoals={0} awayGoals={2} state="finished" status="FT" />
        </Card>
      </Section>
      <Section title="ScoreBlock">
        <Card className="w-full p-6">
          <ScoreBlock home={{ name: "Arsenal", shortName: "ARS" }} away={{ name: "Chelsea", shortName: "CHE" }} homeGoals={goals} awayGoals={1} state="live" status="67'" />
        </Card>
        <Button size="sm" iconStart={<SoccerBall size={18} />} onClick={() => setGoals(goals + 1)}>Goal</Button>
      </Section>
    </div>
  );
}

export function UiKitPage() {
  const { i18n } = useTranslation();
  const [dir, setDir] = useState<"ltr" | "rtl">(i18n.language === "ar" ? "rtl" : "ltr");
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [coach, setCoach] = useState(false);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>({ lat: 29.338, lng: 48.076 });
  const locale = dir === "rtl" ? "ar" : i18n.language;
  return (
    <Page title="UI kit" lead="Every component in light and dark, in either direction." width="lg">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <SegmentedControl label="Direction" value={dir} onChange={setDir} options={[{ value: "ltr", label: "LTR" }, { value: "rtl", label: "RTL" }]} />
        <Button onClick={() => setSheet(true)} iconStart={<UsersThree size={20} />}>Open sheet</Button>
        <Button onClick={() => setDialog(true)}>Open dialog</Button>
        <Button onClick={() => toast.success("Game created", { description: "Share the link so people can join." })}>Toast</Button>
        <Button onClick={() => toast("Salem asked to join", { description: "Thursday beach kickabout", action: { label: "Review", onClick: () => {} } })}>Toast with action</Button>
        <Button id="coach-target" variant="primary" onClick={() => setCoach(true)}>Coach mark</Button>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        {(["light", "dark"] as const).map((th) => (
          <div key={th} data-theme={th} dir={dir} lang={dir === "rtl" ? "ar" : undefined} className="rounded-xl border border-line bg-bg p-5 text-ink desk:p-6">
            <p className="mb-6 text-lg font-semibold">{th === "light" ? "Light" : "Dark"}</p>
            <Gallery locale={locale} dir={dir} />
          </div>
        ))}
      </div>
      <section className="mt-8">
        <h2 className="mb-3 text-sm font-semibold text-ink-muted">MapPinPicker (lazy, MapLibre)</h2>
        <Suspense fallback={<Skeleton className="h-[300px] w-full" rounded="lg" />}>
          <MapPinPicker value={pin} onChange={setPin} label="Pick an area" className="h-[300px] w-full overflow-hidden rounded-lg border border-line" />
        </Suspense>
      </section>
      <Sheet
        open={sheet}
        onOpenChange={setSheet}
        title="Who's in"
        description="8 of 10 players, 2 spots left"
        closeLabel="Close"
        footer={<Button variant="primary" block>Ask to join</Button>}
      >
        <div className="divide-y divide-line">
          {PEOPLE.map((p) => (
            <PlayerRow key={p.name} name={p.name} meta="Salmiya" />
          ))}
        </div>
      </Sheet>
      <Dialog
        open={dialog}
        onOpenChange={setDialog}
        title="Remove Mert from the game?"
        description="He gets a notification and can ask to join again."
        closeLabel="Close"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(false)}>Cancel</Button>
            <Button variant="danger" onClick={() => setDialog(false)}>Remove</Button>
          </>
        }
      />
      <CoachMark open={coach} target="#coach-target" title="Start here" text="Create a game in four short steps." dismissLabel="Got it" onDismiss={() => setCoach(false)} step="1 / 1" />
    </Page>
  );
}
