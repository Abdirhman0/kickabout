// Finished-looking placeholder screens for v2 routes that later phases fill in (PLAN_V2 §2–§4). Each one says what the
// screen will do in one sentence and offers the closest working thing as the single action.
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CalendarPlus, SoccerBall, UsersThree, type Icon } from "@phosphor-icons/react";
import { Badge, buttonClass, Card, EmptyState } from "@pw/ui";
import { Page } from "./Page.tsx";

type To = "/play/pitches" | "/play/open-slots" | "/play" | "/play/teams/nearby";

function Placeholder({ k, icon: I, to }: { k: "gamesNew" | "game" | "group" | "people"; icon: Icon; to: To }) {
  const { t } = useTranslation();
  return (
    <Page title={t(`placeholder.${k}.title`)} width="sm">
      <Card className="p-6 desk:p-8">
        <Badge tone="action" className="mb-2">
          {t("placeholder.soon")}
        </Badge>
        <EmptyState
          className="py-2"
          icon={<I size={24} weight="duotone" />}
          text={t(`placeholder.${k}.text`)}
          action={
            <Link to={to} className={buttonClass({ variant: "primary" })} data-testid="placeholder-action">
              {t(`placeholder.${k}.action`)}
            </Link>
          }
        />
      </Card>
    </Page>
  );
}

export const NewGamePage = () => <Placeholder k="gamesNew" icon={CalendarPlus} to="/play/pitches" />;
export const GamePage = () => <Placeholder k="game" icon={SoccerBall} to="/play/open-slots" />;
export const GroupPage = () => <Placeholder k="group" icon={UsersThree} to="/play" />;
export const PeoplePage = () => <Placeholder k="people" icon={UsersThree} to="/play/teams/nearby" />;
