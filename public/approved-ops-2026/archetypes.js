// Games Workshop, Kill Team Selection cards, checked 2 December 2026.
// https://www.warhammer-community.com/en-gb/downloads/kill-team/
(() => {
  const teams = {
    "Angels of Death": ["Security", "Seek & Destroy"],
    "Battleclade": ["Infiltration", "Recon"],
    // Seek & Destroy is always available. The most frequent Aspect (choose one
    // on a tie) grants one more: Dire Avenger = Security, Howling Banshee =
    // Recon, Striking Scorpion = Infiltration. Selection card, page 3:
    // https://assets.warhammer-community.com/eng_29-04_killl_team_team_rules_blades_of_khaine-p7jsqt6jno-y4kh2lus1f.pdf#page=3
    "Blades of Khaine": ["Seek & Destroy", "Security", "Recon", "Infiltration"],
    "Blooded": ["Infiltration", "Seek & Destroy"],
    "Brood Brothers": ["Infiltration", "Security"],
    "Canoptek Circle": ["Recon", "Security"],
    "Celestian Insidiants": ["Security", "Seek & Destroy"],
    "Chaos Cult": ["Infiltration", "Seek & Destroy"],
    "Corsair Voidscarred": ["Infiltration", "Recon"],
    "Death Korps": ["Security", "Seek & Destroy"],
    "Deathwatch": ["Seek & Destroy", "Security"],
    "Dragon Masters": ["Recon", "Seek & Destroy"],
    "Elucidian Starstriders": ["Recon", "Security"],
    "Exaction Squad": ["Security", "Seek & Destroy"],
    "Farstalker Kinband": ["Infiltration", "Recon"],
    "Fellgor Ravagers": ["Recon", "Seek & Destroy"],
    "Gellerpox Infected": ["Security", "Seek & Destroy"],
    "Goremongers": ["Recon", "Seek & Destroy"],
    "Hand of the Archon": ["Recon", "Seek & Destroy"],
    "Hearthkyn Salvagers": ["Recon", "Security"],
    "Hernkyn Yaegirs": ["Infiltration", "Seek & Destroy"],
    "Hierotek Circle": ["Recon", "Security"],
    "Hunter Clade": ["Recon", "Seek & Destroy"],
    // The selection card permits any archetype.
    "Inquisitorial Agents": ["Seek & Destroy", "Security", "Recon", "Infiltration"],
    "Kasrkin": ["Security", "Seek & Destroy"],
    "Kommandos": ["Infiltration", "Seek & Destroy"],
    "Legion Of The Damned": [],
    "Legionaries": ["Security", "Seek & Destroy"],
    "Mandrakes": ["Infiltration", "Recon"],
    "Murderwing": ["Recon", "Seek & Destroy"],
    "Navy Breachers": ["Security", "Seek & Destroy"],
    "Nemesis Claw": ["Infiltration", "Seek & Destroy"],
    "Nobz Mob": ["Seek & Destroy", "Security"],
    "Novitiates": ["Recon", "Security"],
    "Pathfinders": ["Infiltration", "Recon"],
    "Phobos Strike Team": ["Infiltration", "Recon"],
    "Plague Marines": ["Security", "Seek & Destroy"],
    "Ratlings": ["Security", "Infiltration"],
    "Raveners": ["Infiltration", "Seek & Destroy"],
    "Sanctifiers": ["Security", "Seek & Destroy"],
    "Scout Squad": ["Infiltration", "Recon"],
    "Spectre Squad": ["Infiltration", "Recon"],
    "Strike Force Variel": ["Infiltration", "Seek & Destroy"],
    "Tempestus Aquilons": ["Recon", "Seek & Destroy"],
    "Vespid Stingwings": ["Recon", "Seek & Destroy"],
    "Void-Dancer Troupe": ["Infiltration", "Recon"],
    "Warpcoven": ["Recon", "Security"],
    "Wolf Scouts": ["Recon", "Seek & Destroy"],
    "Wrecka Krew": ["Security", "Seek & Destroy"],
    "Wyrmblade": ["Infiltration", "Seek & Destroy"],
    "XV26 Stealth Battlesuits": ["Infiltration", "Recon"],
  };
  if (typeof module === "object" && module.exports) module.exports = teams;
  else globalThis.AO2026_ARCHETYPES = teams;
})();
