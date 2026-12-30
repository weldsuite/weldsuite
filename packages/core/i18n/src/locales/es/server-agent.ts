/** Spanish text a connected agent says in a chat. See `../en/server-agent.ts`. */
export const serverStrings = {
  connected: {
    onlyOwner: "Me ejecuto en el ordenador de {name}, así que solo {name} puede darme trabajo.",
    anOwner: "mi propietario",
    notFromApi: "Solo acepto trabajo escrito en el propio WeldChat, no a través de la API ni de un asistente conectado.",
    severalApprovals: "Hay varias cosas pendientes de tu aprobación. Usa los botones para indicar cuál.",
    paused: "Estoy en pausa. Actívame en Agentes para darme trabajo.",
    offline: "Ahora no estoy conectado. Empezaré cuando `weld agent connect` se ejecute en tu ordenador.",
    stopped: "Detenido.",
    nothingToStop: "No estaba trabajando en nada aquí.",
    interrupted: "Me interrumpieron antes de terminar. Pídemelo de nuevo para continuar.",
    approval: "Necesito tu aprobación para esto:",
    approvalHow: "Apruébalo o recházalo aquí, o responde `approve` o `reject`.",
    done: "Listo.",
    failed: "Lo siento, no he podido terminar esto: {reason}",
    tooLong: "(El resto de esta respuesta era demasiado largo para publicarlo.)",
  },
  // The agent every workspace has from the start.
  defaultAgent: {
    name: "Asistente",
    description: "Ayuda a todo el espacio de trabajo: busca información, responde preguntas y crea o cambia registros, hojas de cálculo y presentaciones cuando se lo pides.",
  },
};
