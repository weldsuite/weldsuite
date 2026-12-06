import type {
  CoverageCity,
  RegistrationAddress,
  RegistrationCheck,
  RegistrationIdentity,
  RegistrationIdentityType,
  RegistrationProblem,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { problemsByStep, type PurchaseStep } from '@/lib/telephony/registration';
import { AddressStep } from './address-step';
import { CheckStep } from './check-step';
import { DocumentsStep } from './documents-step';
import { IdentityStep } from './identity-step';

/** What the customer has chosen for the registration: all of it saved on the server already. */
export interface RegistrationSelection {
  identityId: string | null;
  /** Of the selected identity, or of the one about to be created. */
  identityType: RegistrationIdentityType | null;
  addressId: string | null;
}

export type RegistrationStep = Extract<PurchaseStep, 'identity' | 'address' | 'documents' | 'check'>;

/**
 * Whether `step` has what it needs to go on: an identity, an address of it, the
 * documents the requirement asks for, a check that passed.
 */
export function canLeaveStep(
  step: PurchaseStep,
  selection: RegistrationSelection,
  documentsComplete: boolean,
  check: RegistrationCheck | null,
): boolean {
  switch (step) {
    case 'identity':
      return selection.identityId !== null;
    case 'address':
      return selection.identityId !== null && selection.addressId !== null;
    case 'documents':
      return documentsComplete;
    case 'check':
      return check?.ok === true;
    default:
      return true;
  }
}

interface RegistrationStepBodyProps {
  step: RegistrationStep;
  requirement: RegistrationRequirement;
  selection: RegistrationSelection;
  onSelectionChange: (selection: RegistrationSelection) => void;
  /** The number's area or city, for the address hint. */
  areaName: string | null;
  searchCity: CoverageCity | null;
  check: RegistrationCheck | null;
  onCheckChange: (check: RegistrationCheck | null) => void;
  /** Problems the server found (the check, or a refused purchase), shown next to the step they belong to. */
  problems: readonly RegistrationProblem[];
  onFix: (step: PurchaseStep) => void;
}

/** The identity, address, documents or check step: shared by the purchase and by fixing a rejected registration. */
export function RegistrationStepBody({
  step,
  requirement,
  selection,
  onSelectionChange,
  areaName,
  searchCity,
  check,
  onCheckChange,
  problems,
  onFix,
}: Readonly<RegistrationStepBodyProps>) {
  const grouped = problemsByStep(problems);

  switch (step) {
    case 'identity':
      return (
        <IdentityStep
          requirement={requirement}
          identityId={selection.identityId}
          identityType={selection.identityType}
          onIdentityTypeChange={(identityType) => onSelectionChange({ ...selection, identityType })}
          onSelect={(identity: RegistrationIdentity) =>
            // Another identity has other addresses and documents: the address starts over.
            onSelectionChange({
              identityId: identity.id,
              identityType: identity.identityType,
              addressId: identity.id === selection.identityId ? selection.addressId : null,
            })
          }
          problems={grouped.identity}
        />
      );
    case 'address':
      return selection.identityId ? (
        <AddressStep
          requirement={requirement}
          identityId={selection.identityId}
          addressId={selection.addressId}
          onSelect={(address: RegistrationAddress) => onSelectionChange({ ...selection, addressId: address.id })}
          areaName={areaName}
          searchCity={searchCity}
          problems={grouped.address}
        />
      ) : null;
    case 'documents':
      return selection.identityId && selection.addressId && selection.identityType ? (
        <DocumentsStep
          requirement={requirement}
          identityType={selection.identityType}
          identityId={selection.identityId}
          addressId={selection.addressId}
          problems={grouped.documents}
        />
      ) : null;
    case 'check':
      return selection.identityId && selection.addressId ? (
        <CheckStep
          requirementId={requirement.id}
          identityId={selection.identityId}
          addressId={selection.addressId}
          result={check}
          onResult={onCheckChange}
          onFix={onFix}
        />
      ) : null;
  }
}
