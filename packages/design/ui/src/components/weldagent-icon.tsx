import type { SVGProps } from 'react';

/**
 * The WeldAgent mark in one colour (`currentColor`): a squircle with a face
 * (two short rounded eyes and a smile) cut out of it. Same shape as
 * `/assets/images/weldagent/icon.svg`, drawn as one even-odd path so it needs
 * no mask and no ids, and padded to draw at 23px in a 24px slot.
 *
 * Decorative by default (`aria-hidden`): it sits next to a label or inside a
 * control that has its own name. Pass `aria-hidden={false}` plus `role="img"`
 * and `aria-label` where it stands alone.
 */
export function WeldAgentIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="1.565 1.565 20.87 20.87" fill="currentColor" aria-hidden="true" {...props}>
      <path
        fillRule="evenodd"
        d="M12 2C19.6 2 22 4.4 22 12s-2.4 10-10 10S2 19.6 2 12 4.4 2 12 2ZM9.5 8.15a1.55 1.55 0 0 1 1.55 1.55v1.4a1.55 1.55 0 0 1-3.1 0v-1.4A1.55 1.55 0 0 1 9.5 8.15ZM14.5 8.15a1.55 1.55 0 0 1 1.55 1.55v1.4a1.55 1.55 0 0 1-3.1 0v-1.4a1.55 1.55 0 0 1 1.55-1.55ZM8.75 15.888Q12 18.212 15.25 15.888A.85 .85 0 0 0 14.25 14.512Q12 16.188 9.75 14.512A.85 .85 0 0 0 8.75 15.888Z"
      />
    </svg>
  );
}
