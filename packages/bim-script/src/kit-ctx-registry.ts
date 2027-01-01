import { units } from "./define";
import { acoustics } from "./kit-acoustics";
import { anchorage } from "./kit-anchorage";
import { pullRequests } from "./kit-pull-requests";
import { branches } from "./kit-branches";
import { barriers } from "./kit-barriers";
import { building, equipment } from "./kit-building";
import { checks } from "./kit-checks";
import { civil } from "./kit-civil";
import { controls } from "./kit-controls";
import { cost } from "./kit-cost";
import { documents } from "./kit-documents";
import { drafting } from "./kit-drafting";
import { electrical } from "./kit-electrical";
import { fireAlarm } from "./kit-fire-alarm";
import { ifc } from "./kit-ifc";
import { markups } from "./kit-markups";
import { mechanical } from "./kit-mechanical";
import { automation } from "./kit-automation";
import { parts } from "./kit-parts";
import { plumbing } from "./kit-plumbing";
import { rendering } from "./kit-rendering";
import { routes } from "./kit-routes";
import { schedule } from "./kit-schedule";
import { sequence } from "./kit-sequence";
import { effects } from "./kit-effects";
import { sightlines } from "./kit-sightlines";
import { charts } from "./kit-charts";
import { thermal } from "./kit-thermal";
import { use } from "./kit-use";
import { games } from "./kit-games";
import { reinforcement } from "./kit-structural-drafting";
import { workcells } from "./kit-workcells";
import { starters } from "./kit-starters";

/** The kit's namespaces, as a script imports them from `@permitzip/bim-script`. */
export const KIT_NAMESPACES: Readonly<Record<string, object>> = {
  units,
  routes,
  parts,
  acoustics,
  anchorage,
  barriers,
  building,
  equipment,
  documents,
  charts,
  markups,
  drafting,
  checks,
  cost,
  schedule,
  electrical,
  fireAlarm,
  plumbing,
  mechanical,
  automation,
  controls,
  sequence,
  thermal,
  civil,
  rendering,
  sightlines,
  effects,
  ifc,
  branches,
  pullRequests,
  use,
  games,
  reinforcement,
  workcells,
  starters,
};
