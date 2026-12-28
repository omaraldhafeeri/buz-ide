// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AtomicTodoPanel } from "./AtomicTodoPanel";
import { useTodoStore } from "@/store/todoStore";
import { useConfigStore } from "@/store/configStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

function renderTodo() {
  return render(
    <TooltipProvider>
      <AtomicTodoPanel />
    </TooltipProvider>
  );
}

describe("AtomicTodoPanel component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ fileTree: [] });
    useConfigStore.setState({
      config: {
        editor: { chat_language: "en" },
        timers: { max_sub_splits_per_task: 2 },
      } as never,
    });
    useTodoStore.setState({
      tasks: [],
      isGenerating: false,
      isSyncing: false,
      splittingTaskIds: [],
      error: null,
    });
  });

  it("renders onboarding state, disables Generate CTA when empty, and enables on input", () => {
    const spy = vi.fn().mockResolvedValue(undefined);
    useTodoStore.setState({ generatePlan: spy });

    renderTodo();
    const textarea = screen.getByPlaceholderText(/Describe your goal/i);
    const generateBtn = screen.getByRole("button", { name: /Generate Atomic Tasks/i });
    expect((generateBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: "Build a REST API in Rust" } });
    expect((generateBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(generateBtn);
    expect(spy).toHaveBeenCalledWith("Build a REST API in Rust", []);
  });

  it("switches empty onboarding UI to Arabic RTL when chat_language is ar", () => {
    useConfigStore.setState({
      config: {
        editor: { chat_language: "ar" },
        timers: { max_sub_splits_per_task: 2 },
      } as never,
    });
    const { container } = renderTodo();
    expect(screen.getByText(/هل لديك ملفات تخطيط جاهزة/i)).toBeTruthy();
    expect(container.querySelector('[dir="rtl"]')).toBeTruthy();
  });

  it("renders active tasks progress badge and error dismissal", () => {
    const clearSpy = vi.fn();
    useTodoStore.setState({
      tasks: [
        { id: "t1", titleEn: "Init project", description: "Setup cargo", status: "done", splitCount: 0, subtasks: [] },
        { id: "t2", titleEn: "Add routes", description: "Create handlers", status: "in_progress", splitCount: 0, subtasks: [] },
      ] as never,
      error: "LLM offline",
      clearError: clearSpy,
    });
    renderTodo();
    expect(screen.getByText("1/2")).toBeTruthy();
    expect(screen.getByText("Init project")).toBeTruthy();
    expect(screen.getByText("Add routes")).toBeTruthy();
    expect(screen.getByText("LLM offline")).toBeTruthy();

    fireEvent.click(screen.getByText("×"));
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });
});
