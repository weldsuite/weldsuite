/** French text a connected agent says in a chat. See `../en/server-agent.ts`. */
export const serverStrings = {
  connected: {
    onlyOwner: "Je m’exécute sur l’ordinateur de {name} : seule cette personne ({name}) peut me confier du travail.",
    anOwner: "mon propriétaire",
    notFromApi: "Je n’accepte que le travail écrit dans WeldChat, pas celui envoyé par l’API ou un assistant connecté.",
    severalApprovals: "Plusieurs actions attendent votre approbation. Utilisez les boutons pour indiquer laquelle.",
    paused: "Je suis en pause. Activez-moi dans Agents pour me confier du travail.",
    offline: "Je ne suis pas connecté pour le moment. Je commencerai dès que `weld agent connect` sera lancé sur votre ordinateur.",
    stopped: "Arrêté.",
    nothingToStop: "Je ne travaillais sur rien ici.",
    interrupted: "J’ai été interrompu avant d’avoir terminé. Redemandez-moi pour continuer.",
    approval: "J’ai besoin de votre approbation pour ceci :",
    approvalHow: "Approuvez ou refusez ici, ou répondez `approve` ou `reject`.",
    done: "Terminé.",
    failed: "Désolé, je n’ai pas pu terminer : {reason}",
    tooLong: "(La suite de cette réponse était trop longue pour être publiée.)",
  },
};
