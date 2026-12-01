"""Verify the configured model using the same synthetic stream as Settings."""
import asyncio

from backend.ai_provider import check


def main():
    result = asyncio.run(check())
    if result['state'] not in ('available', 'local_model_available'):
        raise SystemExit(result['message'])
    print(f"{result['message']} {result['provider']} / {result['model']}")


if __name__ == '__main__':
    main()
