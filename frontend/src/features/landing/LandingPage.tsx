import { Hero } from "../../components/hero/Hero";
import { Problem } from "../../components/problem/Problem";
import { PointOfView } from "../../components/pov/PointOfView";
import { Approach } from "../../components/approach/Approach";
import { Intelligence } from "../../components/intelligence/Intelligence";
import { AirGents } from "../../components/airgents/AirGents";
import { Journey } from "../../components/journey/Journey";
import { Safety } from "../../components/safety/Safety";
import { Command } from "../../components/command/Command";
import { ClosingCta } from "../../components/footer/ClosingCta";
import { Pricing } from "../../components/pricing/Pricing";

export function LandingPage() {
  return (
    <>
      <Hero />
      <Problem />
      <PointOfView />
      <Approach />
      <Intelligence />
      <AirGents />
      <Journey />
      <Safety />
      <Command />
      <Pricing />
      <ClosingCta />
    </>
  );
}
