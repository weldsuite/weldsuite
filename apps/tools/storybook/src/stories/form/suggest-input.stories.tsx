import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { Building2 } from "lucide-react";

import type { AutocompleteOption } from "@weldsuite/ui/components/autocomplete";
import { Label } from "@weldsuite/ui/components/label";
import { SuggestInput } from "@weldsuite/ui/components/suggest-input";

const COMPANIES: AutocompleteOption[] = [
  { value: "1", label: "Acme Bakery", description: "Main branch · Dorpsstraat, Lochem" },
  { value: "2", label: "Acme Logistics", description: "Branch · Havenweg, Rotterdam" },
  { value: "3", label: "Acorn Studio", description: "Legal entity" },
  { value: "4", label: "Globex", description: "No longer registered", disabled: true },
].map((company) => ({ ...company, icon: <Building2 className="size-4" aria-hidden /> }));

const search = async (query: string) => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return COMPANIES.filter((company) => company.label.toLowerCase().includes(query.toLowerCase()));
};

const meta = {
  title: "Form/SuggestInput",
  component: SuggestInput,
  parameters: { layout: "centered" },
  args: {
    onSearch: search,
    onPick: () => undefined,
    suggestionsLabel: "Companies",
    placeholder: "Try “ac”",
  },
  argTypes: {
    placeholder: { control: "text" },
    disabled: { control: "boolean" },
    loading: { control: "boolean" },
    debounceMs: { control: { type: "number", min: 0, step: 50 } },
    minSearchLength: { control: { type: "number", min: 1, step: 1 } },
  },
} satisfies Meta<typeof SuggestInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Any text is fine; a suggestion is only an offer. The arrow keys go into the list and Enter
 * picks the highlighted row; with no row highlighted, Enter submits the form.
 */
export const Default: Story = {
  render: (args) => {
    const [value, setValue] = useState("");
    return (
      <div className="grid w-[340px] gap-2">
        <Label htmlFor="company-name">Company name</Label>
        <SuggestInput
          {...args}
          id="company-name"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onPick={(option) => setValue(option.label)}
        />
      </div>
    );
  },
};

/** `loading` is for the caller's own work, such as fetching what was picked. */
export const Loading: Story = {
  args: { loading: true, defaultValue: "Acme Bakery", "aria-label": "Company name" },
  render: (args) => (
    <div className="w-[340px]">
      <SuggestInput {...args} />
    </div>
  ),
};

export const Disabled: Story = {
  args: { disabled: true, defaultValue: "Acme Bakery", "aria-label": "Company name" },
  render: (args) => (
    <div className="w-[340px]">
      <SuggestInput {...args} />
    </div>
  ),
};
