import { FolderOpen, FileCode2, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Item } from "@/components/ui/item";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function WelcomeTab() {
  const { recentFolders, openFolderPicker, openFilePicker, openFolder } =
    useWorkspaceStore();

  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-background px-6 select-none">
      <div className="w-full max-w-md space-y-7">
        <div className="space-y-1.5 text-center">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            Buz IDE
          </h1>
          <p className="text-sm text-muted-foreground">
            Lightweight editor built for hands-on coding &amp; guided learning.
          </p>
        </div>

        <div className="flex items-center justify-center gap-3">
          <Button onClick={() => void openFolderPicker()} className="min-w-[148px]">
            <FolderOpen className="me-2 h-4 w-4" />
            Open Folder
          </Button>
          <Button
            variant="secondary"
            onClick={() => void openFilePicker()}
            className="min-w-[148px]"
          >
            <FileCode2 className="me-2 h-4 w-4" />
            Open File
          </Button>
        </div>

        {recentFolders.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              <span>Recent</span>
            </div>
            <div className="rounded-lg border border-border/70 bg-card/60 p-1.5 space-y-0.5">
              {recentFolders.map((folder) => (
                <Item
                  key={folder.path}
                  onClick={() => void openFolder(folder.path)}
                  className="justify-between"
                >
                  <span className="truncate font-medium text-foreground">
                    {folder.name}
                  </span>
                  <span className="max-w-[220px] truncate font-mono text-[11px] text-muted-foreground">
                    {folder.path}
                  </span>
                </Item>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
