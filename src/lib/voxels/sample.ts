import { fofrCar } from "./fofr-car";
import { rex } from "./rex";
import {
  boulevardSedan,
  cityBus,
  emberLance,
  harborMule,
  harborTug,
  ionSkiff,
  laneBike,
  mailBiplane,
  marshTank,
  mileHauler,
  monsteraCoupe,
  parcelVan,
  pierDory,
  ridgeJet,
  signalCrate,
  splitPalm,
  stakePickup,
  strikeWasp,
  violetRing,
  yardLoco,
} from "./fleet";
import { kenneyLibrary } from "./kenney";
import { planetLibrary } from "./planets";
import type { ModelSource } from "./types";

export function sampleLibrary(): ModelSource[] {
  return [
    fofrCar(),
    rex(),
    ...planetLibrary(),
    monsteraCoupe(),
    ...kenneyLibrary(),
    boulevardSedan(),
    parcelVan(),
    stakePickup(),
    cityBus(),
    mileHauler(),
    laneBike(),
    yardLoco(),
    harborTug(),
    pierDory(),
    mailBiplane(),
    ridgeJet(),
    ionSkiff(),
    emberLance(),
    harborMule(),
    violetRing(),
    marshTank(),
    strikeWasp(),
    splitPalm(),
    signalCrate(),
  ];
}