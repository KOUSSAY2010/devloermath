from manim import *
import math

config.pixel_width = 1080
config.pixel_height = 1920
config.frame_width = 9
config.frame_height = 16
config.background_color = "#141618"


class DevloerMathScene(Scene):
    """Multi-beat ~40s silent chalkboard animation for @DevloerMath (9:16 vertical)."""

    def construct(self):
        # ── Beat 1: Chalkboard grid, title, formula, axes & envelope intro (8.5s) ──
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
            title, DOWN, buff=0.42
        )

        axes = Axes(
            x_range=[-4, 4, 1],
            y_range=[-3, 3, 1],
            x_length=8.0,
            y_length=7.0,
            axis_config={"stroke_color": "#D8DEE9", "stroke_width": 2.5},
        ).move_to(DOWN * 0.35)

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
        env_label = MathTex(r"\pm e^{-0.22|x|}", font_size=30, color="#A3B18A").next_to(
            axes.c2p(2.2, 1.85), RIGHT, buff=0.15
        )

        self.play(FadeIn(plane), run_time=1.2)
        self.play(Write(title), run_time=1.6)
        self.play(Write(formula), run_time=1.9)
        self.play(Create(axes), run_time=1.5)
        self.play(Create(dashed_upper), Create(dashed_lower), FadeIn(env_label), run_time=2.3)

        # ── Beat 2: Carrier harmonic & primary damped wave trace (10.0s) ──
        def f(x):
            return 2.3 * math.exp(-0.22 * abs(x)) * math.sin(2.4 * x)

        def df(x):
            h = 1e-4
            return (f(x + h) - f(x - h)) / (2 * h)

        harmonic = axes.plot(
            lambda x: 1.45 * math.sin(2.4 * x - 0.5),
            x_range=[-3.9, 3.9],
            color="#F4F1DE",
            stroke_width=2.4,
            stroke_opacity=0.52,
        )
        wave = axes.plot(
            f,
            x_range=[-3.9, 3.9],
            color="#4ECDC4",
            stroke_width=6,
        )

        self.play(Create(harmonic), run_time=2.8)
        self.play(Create(wave), run_time=5.7)
        self.wait(1.5)

        # ── Beat 3: Moving tangent/derivative slope & key peak callout (13.5s) ──
        tracker = ValueTracker(-3.6)

        dot = always_redraw(
            lambda: Dot(
                axes.c2p(tracker.get_value(), f(tracker.get_value())),
                radius=0.13,
                color="#F4F1DE",
            )
        )
        v_line = always_redraw(
            lambda: DashedLine(
                axes.c2p(tracker.get_value(), 0),
                axes.c2p(tracker.get_value(), f(tracker.get_value())),
                color="#A3B18A",
                stroke_width=2,
            )
        )

        def make_tangent():
            x0 = tracker.get_value()
            y0 = f(x0)
            m = df(x0)
            dx = 0.65
            return Line(
                axes.c2p(x0 - dx, y0 - m * dx),
                axes.c2p(x0 + dx, y0 + m * dx),
                color="#E9C46A",
                stroke_width=3.5,
            )

        tangent = always_redraw(make_tangent)
        slope_readout = always_redraw(
            lambda: Text(
                f"dy/dx = {df(tracker.get_value()):+.2f}",
                font_size=26,
                color="#E9C46A",
            ).move_to(axes.c2p(0, -2.95))
        )

        self.play(FadeIn(dot), Create(v_line), Create(tangent), FadeIn(slope_readout), run_time=1.3)
        self.play(tracker.animate.set_value(0.62), run_time=5.2, rate_func=smooth)

        peak_dot = Dot(axes.c2p(0.62, f(0.62)), radius=0.16, color="#E9C46A")
        peak_label = Text("Local Peak (dy/dx ≈ 0)", font_size=24, color="#E9C46A").next_to(
            peak_dot, UP, buff=0.28
        )
        self.play(FadeIn(peak_dot), Write(peak_label), run_time=1.8)
        self.play(tracker.animate.set_value(3.6), run_time=5.2, rate_func=smooth)

        # ── Beat 4: Calm summary, Like / Comment / Subscribe + Clear Heart outro (8.0s) ──
        decay_note = Text(
            "Amplitude decays exponentially as |x| grows",
            font_size=24,
            color="#F4F1DE",
        ).to_edge(DOWN, buff=3.05)

        like_pill = RoundedRectangle(width=2.1, height=0.72, corner_radius=0.36, color="#4ECDC4", stroke_width=3)
        like_txt = Text("LIKE", font_size=22, color="#F4F1DE").move_to(like_pill)
        like_grp = VGroup(like_pill, like_txt)

        comment_pill = RoundedRectangle(width=2.4, height=0.72, corner_radius=0.36, color="#A3B18A", stroke_width=3)
        comment_txt = Text("COMMENT", font_size=22, color="#F4F1DE").move_to(comment_pill)
        comment_grp = VGroup(comment_pill, comment_txt)

        sub_pill = RoundedRectangle(width=2.8, height=0.78, corner_radius=0.39, color="#E63946", fill_color="#E63946", fill_opacity=0.22, stroke_width=3.5)
        sub_txt = Text("SUBSCRIBE", font_size=22, color="#F4F1DE").move_to(sub_pill)

        # Clear heart drawn mathematically via parametric cardioid-style Bezier/Polygon
        heart_pts = [
            [
                0.022 * (16 * (math.sin(t) ** 3)),
                0.022 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)),
                0,
            ]
            for t in [i * 2 * math.pi / 60 for i in range(61)]
        ]
        heart = Polygon(*heart_pts, color="#FF4D6D", fill_color="#FF4D6D", fill_opacity=0.95, stroke_width=2.5)
        heart.next_to(sub_pill, RIGHT, buff=0.25)

        top_cta = VGroup(like_grp, comment_grp).arrange(RIGHT, buff=0.32)
        sub_row = VGroup(sub_pill, sub_txt, heart)
        cta_group = VGroup(top_cta, sub_row).arrange(DOWN, buff=0.30).to_edge(DOWN, buff=1.45)

        footer = Text("@DevloerMath", font_size=26, color="#8D99AE").to_edge(DOWN, buff=0.65)

        self.play(FadeOut(tangent), FadeOut(v_line), FadeIn(decay_note), run_time=1.4)
        self.play(FadeIn(cta_group), FadeIn(footer), run_time=1.8)
        self.play(heart.animate.scale(1.18), run_time=0.6, rate_func=there_and_back)
        self.wait(4.2)
