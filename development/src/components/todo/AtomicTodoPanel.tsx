import { useMemo, useState } from "react";
import {
  FileText,
  GitBranchPlus,
  ListTodo,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { renderInline } from "@/components/chat/MarkdownMessage";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { detectTextDirection } from "@/lib/llm";
import { findCandidatePlanningDocs } from "@/lib/todo";
import { useConfigStore } from "@/store/configStore";
import { useTodoStore } from "@/store/todoStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function AtomicTodoPanel() {
  const { config } = useConfigStore();
  const isArabicUi = config?.editor.chat_language === "ar";
  const { fileTree } = useWorkspaceStore();
  const {
    tasks,
    isGenerating,
    isSyncing,
    splittingTaskIds,
    error,
    generatePlan,
    syncNow,
    splitTask,
    toggleTaskDone,
    toggleSubtaskDone,
    resetTodos,
    clearError,
  } = useTodoStore();

  const [goalInput, setGoalInput] = useState("");
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);

  const candidateDocs = useMemo(
    () => findCandidatePlanningDocs(fileTree),
    [fileTree]
  );

  const maxSplits = config?.timers.max_sub_splits_per_task ?? 2;
  const completedCount = tasks.filter((t) => t.status === "done").length;

  const toggleDocSelection = (path: string) => {
    setSelectedDocs((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleGenerate = async () => {
    const goal =
      goalInput.trim() ||
      (selectedDocs.length > 0
        ? "Generate atomic coding tasks based on the selected planning documents."
        : "");
    if (!goal) return;
    await generatePlan(goal, selectedDocs);
  };

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <ListTodo className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium text-foreground">Atomic To-Do</span>
          {tasks.length > 0 && (
            <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[10px]">
              {completedCount}/{tasks.length}
            </Badge>
          )}
        </div>

        {tasks.length > 0 && (
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  disabled={isSyncing}
                  onClick={() => void syncNow()}
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isSyncing ? "animate-spin text-foreground" : ""}`}
                  />
                  <span>{isArabicUi ? "فحص" : "Sync"}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Instant Diff Sync (checks code changes against tasks now)
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={resetTodos}
                >
                  <RotateCcw className="h-3 w-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Start a new plan</TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between border-b border-destructive/40 bg-destructive/15 px-2.5 py-1 text-[11px] text-destructive-foreground">
          <span className="truncate">{error}</span>
          <button onClick={clearError} className="ms-2 underline">
            ×
          </button>
        </div>
      )}

      {/* Body */}
      <ScrollArea className="min-h-0 flex-1 min-w-0 p-2 [&>div>div]:!block">
        {tasks.length === 0 ? (
          /* Token-Saving Onboarding: Compact so CTA stays visible above the fold */
          <div dir={isArabicUi ? "rtl" : "ltr"} lang={isArabicUi ? "ar" : "en"} className="space-y-1.5">
            <div className="rounded-md border border-border bg-secondary/25 px-2 py-1.5 space-y-0.5 text-[12px]">
              <p className="font-medium leading-snug text-foreground">
                {isArabicUi
                  ? "هل لديك ملفات تخطيط جاهزة قبل البدء؟"
                  : "Have planning docs ready before you start?"}
              </p>
              <p className="text-[12px] leading-snug text-muted-foreground">
                {isArabicUi
                  ? "اختر ملفات التخطيط لتوفير التوكن، أو اكتب هدفك لتوليد مهام ذرية."
                  : "Select planning files to save tokens, or describe your goal to generate atomic tasks."}
              </p>
            </div>

            {candidateDocs.length > 0 && (
              <div className="max-h-24 overflow-y-auto rounded-md border border-border bg-background p-1 space-y-0.5">
                {candidateDocs.map((doc) => {
                  const checked = selectedDocs.includes(doc.path);
                  return (
                    <label
                      key={doc.path}
                      dir="ltr"
                      className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-xs hover:bg-secondary/60"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleDocSelection(doc.path)}
                      />
                      <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-[11px]">
                        {doc.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <Textarea
              dir={goalInput.trim() ? detectTextDirection(goalInput) : (isArabicUi ? "rtl" : "ltr")}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder={isArabicUi ? "اكتب هدفك أو ما تريد بناءه..." : "Describe your goal or what you want to build..."}
              className="min-h-[38px] resize-none px-2 py-1.5 text-xs focus:placeholder:text-transparent"
            />

            <Button
              size="sm"
              className="h-7 w-full gap-1.5 text-xs"
              disabled={
                isGenerating || (!goalInput.trim() && selectedDocs.length === 0)
              }
              onClick={() => void handleGenerate()}
            >
              {isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                {isGenerating ? (isArabicUi ? "جار تفكيك الخطة..." : "Breaking down plan...") : (isArabicUi ? "توليد المهام الذرية" : "Generate Atomic Tasks")}
              </span>
            </Button>
          </div>
        ) : (
          /* Active Atomic To-Do List (English titles + chat-language descriptions) */
          <Accordion type="multiple" className="space-y-1.5">
            {tasks.map((task) => {
              const isDone = task.status === "done";
              const isActive = task.status === "in_progress";
              const canSplit = !isDone && task.splitCount < maxSplits;
              const descDir = detectTextDirection(task.description);

              return (
                <AccordionItem
                  key={task.id}
                  value={task.id}
                  className={`rounded-md border px-2.5 ${
                    isActive
                      ? "border-foreground/30 bg-secondary/40"
                      : "border-border bg-background"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2 py-1.5">
                    <Checkbox
                      checked={isDone}
                      onCheckedChange={() => toggleTaskDone(task.id)}
                      className="shrink-0"
                    />
                    <AccordionTrigger className="min-w-0 flex-1 py-0.5 text-left text-xs font-medium hover:no-underline">
                      <span
                        className={`min-w-0 flex-1 truncate ${
                          isDone ? "line-through text-muted-foreground" : "text-foreground"
                        }`}
                      >
                        {task.titleEn}
                      </span>
                    </AccordionTrigger>
                    {isActive && (
                      <Badge variant="default" className="h-4 shrink-0 px-1.5 text-[9px]">
                        Active
                      </Badge>
                    )}
                    {task.splitCount > 0 && (
                      <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[9px]">
                        Split {task.splitCount}/{maxSplits}
                      </Badge>
                    )}
                  </div>

                  <AccordionContent className="pb-2.5 pt-1 space-y-2">
                    <p
                      dir={descDir}
                      lang={descDir === "rtl" ? "ar" : "en"}
                      className={`text-xs leading-relaxed text-muted-foreground break-words ${
                        descDir === "rtl" ? "text-right" : "text-left"
                      }`}
                    >
                      {renderInline(task.description)}
                    </p>

                    {task.subtasks.length > 0 && (
                      <div className="space-y-2 border-s-2 border-border ps-2.5">
                        {task.subtasks.map((sub) => {
                          const subDir = detectTextDirection(sub.description);
                          return (
                            <div key={sub.id} className="space-y-1">
                              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] font-medium">
                                <Checkbox
                                  checked={sub.completed}
                                  onCheckedChange={() =>
                                    toggleSubtaskDone(task.id, sub.id)
                                  }
                                />
                                <span
                                  className={
                                    sub.completed
                                      ? "line-through text-muted-foreground"
                                      : "text-foreground"
                                  }
                                >
                                  {sub.titleEn}
                                </span>
                              </label>
                              <p
                                dir={subDir}
                                lang={subDir === "rtl" ? "ar" : "en"}
                                className={`text-[12px] leading-relaxed text-muted-foreground break-words ${
                                  subDir === "rtl" ? "text-right pe-1" : "text-left ps-6"
                                }`}
                              >
                                {renderInline(sub.description)}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {canSplit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid={`split-task-btn-${task.id}`}
                        className="h-6 gap-1 px-2 text-[11px] text-foreground"
                        disabled={splittingTaskIds.includes(task.id)}
                        onClick={() => void splitTask(task.id, maxSplits, false)}
                      >
                        {splittingTaskIds.includes(task.id) ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <GitBranchPlus className="h-3 w-3" />
                        )}
                        <span>
                          {splittingTaskIds.includes(task.id)
                            ? isArabicUi
                              ? "جارٍ التفكيك..."
                              : "Breaking down..."
                            : isArabicUi
                            ? "تفكيك لخطوات أصغر"
                            : "Break into smaller steps"}
                        </span>
                      </Button>
                    )}
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        )}
      </ScrollArea>
    </div>
  );
}
