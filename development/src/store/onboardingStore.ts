import { create } from "zustand";

const STORAGE_KEY_COMPLETED = "buz.onboarding.completed";

export type OnboardingStep = 1 | 2;

function readCompleted(): boolean {
  try {
    return (
      typeof localStorage !== "undefined" &&
      localStorage.getItem(STORAGE_KEY_COMPLETED) === "1"
    );
  } catch {
    return false;
  }
}

interface OnboardingStoreState {
  isOpen: boolean;
  completed: boolean;
  step: OnboardingStep;

  openWizard: (initialStep?: OnboardingStep) => void;
  closeWizard: () => void;
  setStep: (step: OnboardingStep) => void;
  completeOnboarding: () => void;
  resetOnboarding: () => void;
}

export const useOnboardingStore = create<OnboardingStoreState>((set) => ({
  isOpen: false,
  completed: readCompleted(),
  step: 1,

  openWizard: (initialStep = 1) => {
    set({ isOpen: true, step: initialStep });
  },

  closeWizard: () => {
    set({ isOpen: false });
  },

  setStep: (step) => set({ step }),

  completeOnboarding: () => {
    try {
      localStorage.setItem(STORAGE_KEY_COMPLETED, "1");
    } catch {
      // ignore
    }
    set({ completed: true, isOpen: false, step: 1 });
  },

  resetOnboarding: () => {
    try {
      localStorage.removeItem(STORAGE_KEY_COMPLETED);
    } catch {
      // ignore
    }
    set({
      isOpen: false,
      completed: false,
      step: 1,
    });
  },
}));
