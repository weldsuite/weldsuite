// WeldMeet's guest routes (rust/modules/meet/src/guest.rs, /public/meet) and settings (settings.rs), merged with the
// other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Guest access is not configured": "El acceso de invitados no está configurado",
  "This meeting is restricted to workspace members": "Esta reunión está restringida a los miembros del espacio de trabajo",
  "You are no longer in this meeting": "Ya no formas parte de esta reunión",
  "You are not invited to this meeting": "No estás invitado a esta reunión",
  "Wait for the host to let you in": "Espera a que el organizador te deje entrar",
  "This name can't be used in this meeting": "Este nombre no se puede usar en esta reunión",
  "Failed to fetch meeting settings": "No se pudo obtener la configuración de reuniones",
  "Failed to update meeting settings": "No se pudo actualizar la configuración de reuniones",
};
