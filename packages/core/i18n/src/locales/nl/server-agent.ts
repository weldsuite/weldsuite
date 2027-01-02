/** Tekst die een verbonden agent zelf in een chat zet. Zie `../en/server-agent.ts`. */
export const serverStrings = {
  connected: {
    onlyOwner: "Ik draai op de computer van {name}, dus alleen {name} kan mij werk geven.",
    anOwner: "mijn eigenaar",
    notFromApi: "Ik neem alleen werk aan dat in WeldChat zelf is geschreven, niet via de API of een verbonden assistent.",
    severalApprovals: "Er wachten meerdere dingen op je goedkeuring. Geef met de knoppen aan welke je bedoelt.",
    paused: "Ik ben gepauzeerd. Activeer me onder Agents om me werk te geven.",
    offline: "Ik ben nu niet verbonden. Ik begin hieraan zodra `weld agent connect` op je computer draait.",
    stopped: "Gestopt.",
    nothingToStop: "Ik was hier nergens mee bezig.",
    interrupted: "Ik werd onderbroken voordat ik dit af had. Vraag het me opnieuw om verder te gaan.",
    approval: "Hiervoor heb ik je goedkeuring nodig:",
    approvalHow: "Keur het hier goed of wijs het af, of antwoord met `approve` of `reject`.",
    done: "Klaar.",
    failed: "Sorry, ik kon dit niet afmaken: {reason}",
    tooLong: "(De rest van dit antwoord was te lang om te plaatsen.)",
  },
  // The agent every workspace has from the start.
  defaultAgent: {
    name: "Assistent",
    description: "Helpt iedereen in de werkruimte: zoekt dingen op, beantwoordt vragen en maakt of wijzigt gegevens, spreadsheets en presentaties als je erom vraagt.",
  },
};
