import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "@storybook/test";

import { Avatar, AvatarFallback } from "@weldsuite/ui/components/avatar";
import { DropdownMenuItem, DropdownMenuLabel } from "@weldsuite/ui/components/dropdown-menu";
import { PresenceAvatars, type PresencePerson } from "@weldsuite/ui/components/presence-avatars";

// The platform passes its CollabPeerAvatar (the member's picture, ringed in
// their cursor color); this stand-in draws the same ring and fill.
function PeerAvatar({ name, color }: Readonly<{ name: string; color: string }>) {
  return (
    <Avatar className="size-7 border-2 border-background" style={{ boxShadow: `0 0 0 2px ${color}` }}>
      <AvatarFallback className="text-[10px] font-medium text-white" style={{ backgroundColor: color }}>
        {name
          .split(" ")
          .map((word) => word.charAt(0))
          .join("")}
      </AvatarFallback>
    </Avatar>
  );
}

const PEOPLE = [
  { id: "u1", name: "Ada Lovelace", color: "#e5484d" },
  { id: "u2", name: "Grace Hopper", color: "#30a46c" },
  { id: "u3", name: "Alan Turing", color: "#0090ff" },
  { id: "u4", name: "Edsger Dijkstra", color: "#f76b15" },
  { id: "u5", name: "Barbara Liskov", color: "#8e4ec6" },
  { id: "u6", name: "Ken Thompson", color: "#12a594" },
  { id: "u7", name: "Margaret Hamilton", color: "#d6409f" },
];

const people = (count: number, extra?: (name: string) => Partial<PresencePerson>): PresencePerson[] =>
  PEOPLE.slice(0, count).map(({ id, name, color }) => ({
    id,
    label: name,
    avatar: <PeerAvatar name={name} color={color} />,
    ...extra?.(name),
  }));

const meta = {
  title: "Data Display/Presence Avatars",
  component: PresenceAvatars,
  parameters: { layout: "centered" },
  args: { people: people(3), label: "People on this page" },
} satisfies Meta<typeof PresenceAvatars>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Hover or focus an avatar for the name. Nobody else here renders nothing. */
export const Default: Story = {};

/** Past `max` the rest fold into a count; its tooltip names them. */
export const Overflow: Story = {
  args: { people: people(7), max: 4 },
};

/** Clicking goes to where the person is (WeldDocs, WeldSheets, WeldKnow). */
export const Clickable: Story = {
  args: {
    people: people(3, (name) => ({
      label: name === "Grace Hopper" ? `${name} (viewing)` : name,
      onSelect: fn(),
    })),
  },
};

/** Each avatar opens a menu about the person (WeldBoard: go to, follow). */
export const WithMenu: Story = {
  args: {
    people: people(3, (name) => ({
      menu: (
        <>
          <DropdownMenuLabel>{name}</DropdownMenuLabel>
          <DropdownMenuItem>Go to {name}</DropdownMenuItem>
          <DropdownMenuItem>Follow</DropdownMenuItem>
        </>
      ),
    })),
  },
};
