import { fofrCar } from "./fofr-car";
import { paintCars } from "./paint-cars";
import { bisonCar, lumenCar, nookCar, vesperCar } from "./variants";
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
import { racingLibrary } from "./racing";
import { planetLibrary } from "./planets";
import { fieldCottage, fieldHalftrack, fieldJeep, fieldOak, fieldShed, fieldTank } from "./field";
import { cinderKite } from "./ships";
import type { ModelSource } from "./types";

export function sampleLibrary(): ModelSource[] {
  return [
    fofrCar(),
    ...paintCars(),
    vesperCar(),
    nookCar(),
    lumenCar(),
    bisonCar(),
    rex(),
    ...planetLibrary(),
    monsteraCoupe(),
    ...kenneyLibrary(),
    ...racingLibrary(),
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
    cinderKite(),
    fieldJeep(),
    fieldTank(),
    fieldHalftrack(),
    fieldCottage(),
    fieldShed(),
    fieldOak(),
    emberLance(),
    harborMule(),
    violetRing(),
    marshTank(),
    strikeWasp(),
    splitPalm(),
    signalCrate(),
  ];
}