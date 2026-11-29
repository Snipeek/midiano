/** Экспоненциальное сглаживание: возвращает функцию, которая тянет текущее значение к цели на долю scale за шаг. */
export const smoothTarget = (init = 1, scale = 0.1): ((target: number) => number) => {
    let current = init;

    return (target: number): number => {
        current += (target - current) * scale;
        return current;
    } 
}