from manim import *
import math

config.pixel_width = 1080
config.pixel_height = 1920
config.frame_width = 9
config.frame_height = 16
config.background_color = "#141618"


class DevloerMathScene(Scene):
    def construct(self):
        # Chalkboard grid
        plane = NumberPlane(
            x_range=[-4.5, 4.5, 1],
            y_range=[-7.5, 7.5, 1],
            background_line_style={
                "stroke_color": "#2E343B",
                "stroke_width": 1.6,
                "stroke_opacity": 0.55,
            },
            axis_config={
                "stroke_color": "#E6E8E6",
                "stroke_width": 2.4,
                "include_tip": True,
                "tip_length": 0.22,
            },
        )

        title = Text("Damped Wave & Envelope", font_size=40, color="#F4F1DE").to_edge(UP, buff=1.2)
        formula = MathTex(r"y = e^{-0.22|x|} \sin(2.4x)", font_size=44, color="#4ECDC4").next_to(
            title, DOWN, buff=0.45
        )

        axes = Axes(
            x_range=[-4, 4, 1],
            y_range=[-3, 3, 1],
            x_length=8.0,
            y_length=7.0,
            axis_config={"stroke_color": "#D8DEE9", "stroke_width": 2.5},
        ).move_to(DOWN * 0.4)

        upper_env = axes.plot(
            lambda x: 2.3 * math.exp(-0.22 * abs(x)),
            x_range=[-3.9, 3.9],
            color="#A3B18A",
            stroke_width=3,
        )
        lower_env = axes.plot(
            lambda x: -2.3 * math.exp(-0.22 * abs(x)),
            x_range=[-3.9, 3.9],
            color="#A3B18A",
            stroke_width=3,
        )
        dashed_upper = DashedVMobject(upper_env, num_dashes=36)
        dashed_lower = DashedVMobject(lower_env, num_dashes=36)

        wave = axes.plot(
            lambda x: 2.3 * math.exp(-0.22 * abs(x)) * math.sin(2.4 * x),
            x_range=[-3.9, 3.9],
            color="#4ECDC4",
            stroke_width=6,
        )
        harmonic = axes.plot(
            lambda x: 1.45 * math.sin(2.4 * x - 0.5),
            x_range=[-3.9, 3.9],
            color="#F4F1DE",
            stroke_width=2.5,
            stroke_opacity=0.6,
        )

        tracker = ValueTracker(-3.8)
        dot = always_redraw(
            lambda: Dot(
                axes.c2p(
                    tracker.get_value(),
                    2.3 * math.exp(-0.22 * abs(tracker.get_value())) * math.sin(2.4 * tracker.get_value()),
                ),
                radius=0.12,
                color="#F4F1DE",
            )
        )
        v_line = always_redraw(
            lambda: DashedLine(
                axes.c2p(tracker.get_value(), 0),
                axes.c2p(
                    tracker.get_value(),
                    2.3 * math.exp(-0.22 * abs(tracker.get_value())) * math.sin(2.4 * tracker.get_value()),
                ),
                color="#A3B18A",
                stroke_width=2,
            )
        )

        footer = Text("@DevloerMath", font_size=28, color="#8D99AE").to_edge(DOWN, buff=1.1)

        self.play(FadeIn(plane), run_time=1.0)
        self.play(Write(title), run_time=1.2)
        self.play(Write(formula), run_time=1.5)
        self.play(Create(axes), run_time=1.2)
        self.play(Create(dashed_upper), Create(dashed_lower), run_time=1.8)
        self.play(Create(harmonic), run_time=1.6)
        self.play(Create(wave), run_time=3.5)
        self.play(FadeIn(dot), Create(v_line), run_time=0.8)
        self.play(tracker.animate.set_value(3.8), run_time=6.5, rate_func=smooth)
        self.play(FadeIn(footer), run_time=0.9)
        self.wait(2.0)
