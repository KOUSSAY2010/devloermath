from manim import *
import math

config.pixel_width = 1920
config.pixel_height = 1080
config.frame_width = 16
config.frame_height = 9
config.background_color = "#141618"


class DevloerMathLongScene(Scene):
    """Multi-chapter 16:9 (~5-minute / 300s) chalkboard deep-dive for @DevloerMath."""

    def construct(self):
        # ── Chapter 1: Introduction & Chalkboard Setup (40s) ──
        plane = NumberPlane(
            x_range=[-8, 8, 1],
            y_range=[-4.5, 4.5, 1],
            background_line_style={
                "stroke_color": "#2E343B",
                "stroke_width": 1.4,
                "stroke_opacity": 0.5,
            },
            axis_config={
                "stroke_color": "#E6E8E6",
                "stroke_width": 2.2,
                "include_tip": True,
                "tip_length": 0.2,
            },
        )
        title = Text("Fourier Harmonics & Damped Oscillations", font_size=44, color="#F4F1DE").to_edge(UP, buff=0.55)
        subtitle = Text("A Visual Chalkboard Deep Dive", font_size=26, color="#A3B18A").next_to(title, DOWN, buff=0.22)
        formula = MathTex(
            r"f_N(x) = e^{-0.18|x|} \sum_{k=1}^{N} \frac{\sin((2k-1)x)}{2k-1}",
            font_size=40,
            color="#4ECDC4",
        ).next_to(subtitle, DOWN, buff=0.35)

        self.play(FadeIn(plane), run_time=3.0)
        self.play(Write(title), run_time=4.0)
        self.play(FadeIn(subtitle), run_time=3.0)
        self.play(Write(formula), run_time=6.0)
        self.wait(24.0)

        # ── Chapter 2: Building the Square-Wave Harmonics Step by Step (80s) ──
        self.play(FadeOut(subtitle), formula.animate.scale(0.8).to_corner(UR, buff=0.45), title.animate.scale(0.75).to_corner(UL, buff=0.45), run_time=3.0)

        axes = Axes(
            x_range=[-6.5, 6.5, 1],
            y_range=[-1.8, 1.8, 0.5],
            x_length=13.2,
            y_length=5.8,
            axis_config={"stroke_color": "#D8DEE9", "stroke_width": 2.4},
        ).move_to(DOWN * 0.35)
        self.play(Create(axes), run_time=4.0)

        def partial_sum(x, n_terms):
            total = 0.0
            for k in range(1, n_terms + 1):
                m = 2 * k - 1
                total += math.sin(m * x) / m
            return (4.0 / math.pi) * total

        prev_curve = None
        for n_terms, col, wait_sec in [(1, "#8D99AE", 10.0), (3, "#A3B18A", 12.0), (7, "#E9C46A", 14.0), (15, "#4ECDC4", 17.0)]:
            label = Text(f"Harmonics N = {n_terms}", font_size=28, color=col).to_edge(DOWN, buff=0.45)
            curve = axes.plot(lambda x, n=n_terms: partial_sum(x, n), x_range=[-6.2, 6.2], color=col, stroke_width=4)
            if prev_curve is None:
                self.play(Create(curve), FadeIn(label), run_time=6.0)
            else:
                self.play(Transform(prev_curve, curve), FadeIn(label), run_time=6.0)
            self.wait(wait_sec)
            self.play(FadeOut(label), run_time=1.0)
            if prev_curve is None:
                prev_curve = curve

        # ── Chapter 3: Applying Exponential Damping Envelope (85s) ──
        env_up = DashedVMobject(
            axes.plot(lambda x: 1.35 * math.exp(-0.18 * abs(x)), x_range=[-6.2, 6.2], color="#A3B18A", stroke_width=2.8),
            num_dashes=48,
        )
        env_lo = DashedVMobject(
            axes.plot(lambda x: -1.35 * math.exp(-0.18 * abs(x)), x_range=[-6.2, 6.2], color="#A3B18A", stroke_width=2.8),
            num_dashes=48,
        )
        damped_curve = axes.plot(
            lambda x: math.exp(-0.18 * abs(x)) * partial_sum(x, 15),
            x_range=[-6.2, 6.2],
            color="#4ECDC4",
            stroke_width=5,
        )
        chap3_txt = Text("Multiplying by Exponential Decay e^(-0.18|x|)", font_size=26, color="#F4F1DE").to_edge(DOWN, buff=0.45)
        self.play(Create(env_up), Create(env_lo), FadeIn(chap3_txt), run_time=6.0)
        self.wait(10.0)
        self.play(Transform(prev_curve, damped_curve), run_time=8.0)
        self.wait(59.0)
        self.play(FadeOut(chap3_txt), run_time=2.0)

        # ── Chapter 4: Tangent Slope Explorer & Derivative Insight (65s) ──
        def f_damped(x):
            return math.exp(-0.18 * abs(x)) * partial_sum(x, 15)

        def df_damped(x):
            h = 1e-3
            return (f_damped(x + h) - f_damped(x - h)) / (2.0 * h)

        tracker = ValueTracker(-5.2)
        dot = always_redraw(lambda: Dot(axes.c2p(tracker.get_value(), f_damped(tracker.get_value())), radius=0.11, color="#F4F1DE"))
        tangent = always_redraw(
            lambda: Line(
                axes.c2p(tracker.get_value() - 0.8, f_damped(tracker.get_value()) - df_damped(tracker.get_value()) * 0.8),
                axes.c2p(tracker.get_value() + 0.8, f_damped(tracker.get_value()) + df_damped(tracker.get_value()) * 0.8),
                color="#E9C46A",
                stroke_width=3.2,
            )
        )
        slope_txt = always_redraw(
            lambda: Text(f"x = {tracker.get_value():+.2f}   |   dy/dx = {df_damped(tracker.get_value()):+.2f}", font_size=26, color="#E9C46A").to_edge(DOWN, buff=0.45)
        )
        self.play(FadeIn(dot), Create(tangent), FadeIn(slope_txt), run_time=3.0)
        self.play(tracker.animate.set_value(0.0), run_time=28.0, rate_func=smooth)
        self.wait(6.0)
        self.play(tracker.animate.set_value(5.2), run_time=26.0, rate_func=smooth)
        self.play(FadeOut(tangent), FadeOut(dot), FadeOut(slope_txt), run_time=2.0)

        # ── Chapter 5: Calm Summary & Like / Comment / Subscribe + Heart Outro (30s) ──
        like_pill = RoundedRectangle(width=2.6, height=0.75, corner_radius=0.37, color="#4ECDC4", stroke_width=3)
        like_txt = Text("LIKE", font_size=24, color="#F4F1DE").move_to(like_pill)
        comm_pill = RoundedRectangle(width=2.9, height=0.75, corner_radius=0.37, color="#A3B18A", stroke_width=3)
        comm_txt = Text("COMMENT", font_size=24, color="#F4F1DE").move_to(comm_pill)
        sub_pill = RoundedRectangle(width=3.2, height=0.82, corner_radius=0.41, color="#E63946", fill_color="#E63946", fill_opacity=0.25, stroke_width=3.5)
        sub_txt = Text("SUBSCRIBE", font_size=24, color="#F4F1DE").move_to(sub_pill)
        heart_pts = [
            [0.025 * (16 * (math.sin(t) ** 3)), 0.025 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)), 0]
            for t in [i * 2 * math.pi / 60 for i in range(61)]
        ]
        heart = Polygon(*heart_pts, color="#FF4D6D", fill_color="#FF4D6D", fill_opacity=0.95, stroke_width=2.5).next_to(sub_pill, RIGHT, buff=0.25)

        cta_row = VGroup(VGroup(like_pill, like_txt), VGroup(comm_pill, comm_txt), VGroup(sub_pill, sub_txt, heart)).arrange(RIGHT, buff=0.45).to_edge(DOWN, buff=0.45)
        self.play(FadeIn(cta_row), run_time=3.0)
        self.play(heart.animate.scale(1.18), run_time=1.0, rate_func=there_and_back)
        self.wait(26.0)
