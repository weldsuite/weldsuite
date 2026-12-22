/**
 * Whether a port-in can be started. No edition can submit one yet: the routes
 * are Telnyx's and `POST /api/porting/:id/submit` answers 503 (it billed
 * through a service only Global had). Until that works, the Port button, the
 * wizard and a draft's Resume button are hidden; orders that exist stay
 * viewable and cancellable.
 */
export const NUMBER_PORTING_OFFERED: boolean = false;
