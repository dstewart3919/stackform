import { fofrCar } from "./fofr-car";
import {
  emberLance,
  harborMule,
  ionSkiff,
  marshTank,
  monsteraCoupe,
  ridgeJet,
  signalCrate,
  splitPalm,
  strikeWasp,
  violetRing,
} from "./fleet";
import type { ModelSource } from "./types";

export function sampleLibrary(): ModelSource[] {
  return [
    fofrCar(),
    monsteraCoupe(),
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
