import type { Meta, StoryObj } from "@storybook/react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@weldsuite/ui/components/button";
import {
  ButtonGroup,
  ButtonGroupSeparator,
  ButtonGroupText,
} from "@weldsuite/ui/components/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@weldsuite/ui/components/dropdown-menu";

const meta = {
  title: "Primitives/ButtonGroup",
  component: ButtonGroup,
} satisfies Meta<typeof ButtonGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Outline buttons have a border of their own, so they need no separator. */
export const Outline: Story = {
  render: () => (
    <ButtonGroup>
      <Button variant="outline" size="sm">
        Day
      </Button>
      <Button variant="outline" size="sm">
        Week
      </Button>
      <Button variant="outline" size="sm">
        Month
      </Button>
    </ButtonGroup>
  ),
};

/** A primary action with more choices under its arrow, like Send in WeldMail. */
export const SplitButton: Story = {
  render: () => (
    <ButtonGroup>
      <Button size="sm">Share</Button>
      <ButtonGroupSeparator />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" aria-label="Download">
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Download</DropdownMenuLabel>
          <DropdownMenuItem>Microsoft Excel (.xlsx)</DropdownMenuItem>
          <DropdownMenuItem>CSV, current sheet (.csv)</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  ),
};

export const WithText: Story = {
  render: () => (
    <ButtonGroup>
      <Button variant="outline" size="icon-sm" aria-label="Previous">
        <ChevronLeft />
      </Button>
      <ButtonGroupText>Page 2 of 8</ButtonGroupText>
      <Button variant="outline" size="icon-sm" aria-label="Next">
        <ChevronRight />
      </Button>
    </ButtonGroup>
  ),
};

export const Vertical: Story = {
  render: () => (
    <ButtonGroup orientation="vertical">
      <Button variant="outline" size="sm">
        Top
      </Button>
      <Button variant="outline" size="sm">
        Middle
      </Button>
      <Button variant="outline" size="sm">
        Bottom
      </Button>
    </ButtonGroup>
  ),
};
