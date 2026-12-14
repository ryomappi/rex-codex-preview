rex.action{
  name = "codex_preview",
  title = "Codex Markdown Preview",
  run = function(ctx, args)
    rex.session.new_split{
      direction = "horizontal",
      side = "after",
      focus = true,
      layout = rex.layout.block{
        flavor = "com.superlogical.terminal.shell",
        options = { command = { "/bin/zsh", "-lc", "exec ~/.local/bin/rex-preview --pick" } },
      },
    }
  end,
}
rex.bind("cmd+shift+m", "codex_preview")
