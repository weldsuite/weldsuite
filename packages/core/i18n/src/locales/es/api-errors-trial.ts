// The new-workspace trial's API error messages (ADR BILL-020: rust/modules/core-billing/src/trial.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace can't start a trial. Choose a plan to subscribe to instead.":
    'Este espacio de trabajo no puede iniciar una prueba. Elige un plan al que suscribirte.',
  "This workspace can't start on the Free plan. Choose another plan instead.":
    "Este espacio de trabajo no puede empezar con el plan Free. Elige otro plan.",
  "You already have a workspace on the Free plan. Choose another plan for this one.":
    "Ya tienes un espacio de trabajo con el plan Free. Elige otro plan para este.",
  "Give the country as its two-letter ISO code, such as NL.":
    'Indica el país con su código ISO de dos letras, como NL.',
  "Plans for private use are not available yet.":
    'Los planes para uso privado aún no están disponibles.',
  "The withdrawal period of this plan is over. You can still cancel the plan.":
    'El plazo de desistimiento de este plan ha terminado. Todavía puedes cancelar el plan.',
  "This plan can't be stopped before the period you paid for ends. Cancel it to stop it from renewing.":
    'Este plan no se puede detener antes de que termine el período pagado. Cancélalo para que no se renueve.',
  "Say whether the person you invite is 16 or older.":
    'Indica si la persona que invitas tiene 16 años o más.',
  "Only their parent or guardian can invite someone younger than 16.":
    'Solo su padre, madre o tutor puede invitar a alguien menor de 16 años.',
  "Invite people from Settings › Team Members.":
    'Invita a personas desde Configuración › Miembros del Equipo.',
  "Enter a mobile number from the Netherlands, Belgium, Germany, France or Spain.":
    "Introduce un número de móvil de los Países Bajos, Bélgica, Alemania, Francia o España.",
  "Too many codes were sent. Try again tomorrow.":
    "Se han enviado demasiados códigos. Inténtalo de nuevo mañana.",
  "We can't send a code right now. Try again later.":
    "Ahora no podemos enviar un código. Inténtalo más tarde.",
  "That code isn't right. Check the message and try again.":
    "Ese código no es correcto. Revisa el mensaje e inténtalo de nuevo.",
  "That code no longer works. Ask for a new one.":
    "Ese código ya no funciona. Pide uno nuevo.",
  "Confirm your mobile number to start on the Free plan.":
    "Confirma tu número de móvil para empezar con el plan Free.",
  "This number was already used for a Free workspace. Use another number or choose a paid plan.":
    "Este número ya se ha usado para un espacio de trabajo Free. Usa otro número o elige un plan de pago.",
};
