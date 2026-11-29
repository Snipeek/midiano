type ContextMenuAction = {
    label: string;
    run: () => void | Promise<void>;
    danger?: boolean;
};

type ContextMenuItem = ContextMenuAction | 'separator';

export function createContextMenu() {
    let dismiss: (() => void) | undefined;
    const close = (): void => dismiss?.();

    const open = (
        x: number,
        y: number,
        items: ContextMenuItem[],
        { focusFirst = true }: { focusFirst?: boolean } = {},
    ): void => {
        close();
        const menu = document.createElement('div');
        menu.className = 'ui-ctx';
        menu.setAttribute('role', 'menu');

        for (const item of items) {
            if (item === 'separator') {
                const separator = document.createElement('div');
                separator.className = 'ui-ctx-sep';
                menu.append(separator);
                continue;
            }
            const button = document.createElement('button');
            button.type = 'button';
            button.className = item.danger ? 'ui-ctx-item ui-ctx-danger' : 'ui-ctx-item';
            button.textContent = item.label;
            button.setAttribute('role', 'menuitem');
            button.addEventListener('click', () => {
                close();
                void item.run();
            });
            menu.append(button);
        }

        document.body.append(menu);
        const { width, height } = menu.getBoundingClientRect();
        const viewportMargin = 8;
        menu.style.left = Math.min(x, window.innerWidth - width - viewportMargin) + 'px';
        menu.style.top = Math.min(y, window.innerHeight - height - viewportMargin) + 'px';

        const onOutsidePointerDown = (event: PointerEvent): void => {
            if (event.target instanceof Node && !menu.contains(event.target)) close();
        };
        const onEscape = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
            }
        };
        dismiss = () => {
            document.removeEventListener('pointerdown', onOutsidePointerDown, true);
            document.removeEventListener('keydown', onEscape, true);
            menu.remove();
            dismiss = undefined;
        };
        document.addEventListener('pointerdown', onOutsidePointerDown, true);
        document.addEventListener('keydown', onEscape, true);
        if (focusFirst) menu.querySelector('button')?.focus();
    };

    return { open, close };
}
