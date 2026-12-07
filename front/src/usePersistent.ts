import { useCallback, useState } from 'react'
function parseJsonSafely<T>(input: string): T | undefined {
    try {
        return JSON.parse(input) as T
    } catch {
        return undefined
    }
}

export function usePersistent<T>(key: string, init: T): [value: T, update: (newValue: T) => void] {
    const [value, setValue] = useState<T>(
        (() => {
            const cached = localStorage.getItem(key)
            if (cached) {
                return parseJsonSafely<T>(cached) ?? init
            } else {
                localStorage.setItem(key, JSON.stringify(init))
                return init
            }
        })()
    )

    const update = useCallback((newValue: T): void => {
        setValue(newValue)
        localStorage.setItem(key, JSON.stringify(newValue))
    }, [key])

    return [value, update]
}
