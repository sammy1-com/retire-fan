# retire-fan

A single "you will have X" number hides how wide the range of outcomes is. This runs 2000 random savings paths and draws the spread as a fan.

![retire-fan](docs/screenshot.jpg)

## Run it

```
open index.html        # or double-click it, no server or build step
```

The model is simple: monthly lognormal returns from your expected return and volatility, contributions added at month end, seeded so "Run again" is the only thing that changes the draw. Real markets have fatter tails and clustered bad years, so treat the spread as a lower bound. Not financial advice.

Checked in Chromium: with volatility 0 the median equals the closed-form future value (381,063 for the default inputs), the toggle, the input checks and hover all work. There is no automated test suite.

Live: https://sammy1-com.github.io/retire-fan/
